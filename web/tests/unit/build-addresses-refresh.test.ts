import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addressKey } from '../../lib/listings/addresses/key.ts'
import { createS3Client } from '../../lib/listings/addresses/s3.ts'
import { slugify } from '../../lib/listings/slug.ts'
import { DEFAULT_BUILD_OPTIONS, markerCovers, parseBuildArgs, parseStates } from '../../scripts/addresses/build-lib.ts'
import { compareReleases, jsonText, newestRelease, withAddressesRelease } from '../../scripts/addresses/common.ts'
import {
  checkKeyCases,
  checkSample,
  checkStateLoss,
  checkStatesPresent,
  chooseDeletions,
  loadKeyCases,
  releasesToDelete,
  parseRefreshArgs,
  pickFiles,
} from '../../scripts/addresses/refresh-lib.ts'
import { parseUploadArgs, releaseFiles, uploadRelease } from '../../scripts/addresses/upload-lib.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'

// --- release names ---

test('releases: the newest of several names', () => {
  assert.equal(newestRelease(['2026-10-21.0', '2026-12-16.0', '2026-11-18.0']), '2026-12-16.0')
  assert.equal(newestRelease(['2026-12-16.0', '2026-12-16.1']), '2026-12-16.1')
  assert.equal(newestRelease(['2026-12-16.9', '2026-12-16.10']), '2026-12-16.10', 'the patch number is a number')
  assert.equal(newestRelease(['latest', 'README', '2025-01-01.0']), '2025-01-01.0', 'other names are ignored')
  assert.equal(newestRelease([]), null)
  assert.ok(compareReleases('2026-11-18.0', '2026-12-16.0') < 0)
  assert.throws(() => compareReleases('x', '2026-12-16.0'))
})

// --- the refresh checks ---

test('check: a state that lost 6% fails, 4% passes, exactly 5% passes', () => {
  assert.equal(checkStateLoss({ CA: 1000 }, { CA: 940 }).ok, false)
  assert.equal(checkStateLoss({ CA: 1000 }, { CA: 960 }).ok, true)
  assert.equal(checkStateLoss({ CA: 1000 }, { CA: 950 }).ok, true)
  assert.equal(checkStateLoss({ CA: 1000 }, { CA: 1200 }).ok, true)
  const failed = checkStateLoss({ CA: 1000, NV: 500 }, { CA: 940, NV: 500 })
  assert.match(failed.message, /CA 1000 -> 940/)
})

test('check: a state that vanished fails', () => {
  const gone = checkStatesPresent({ CA: 10, NV: 5, HI: 0 }, { CA: 10 })
  assert.equal(gone.ok, false)
  assert.match(gone.message, /NV/)
  assert.doesNotMatch(gone.message, /HI/, 'a state that had none is not missed')
  assert.equal(checkStatesPresent({ CA: 10, HI: 0 }, { CA: 10, NV: 3 }).ok, true)
})

test('check: 94% of the samples fails, 95% passes', () => {
  assert.equal(checkSample(188, 200).ok, false)
  assert.equal(checkSample(190, 200).ok, true)
  assert.equal(checkSample(200, 200).ok, true)
  assert.equal(checkSample(0, 0).ok, false)
  assert.match(checkSample(188, 200).message, /188 of 200/)
})

test('check: the key cases of the fixture pass, and a wrong rule fails', () => {
  const cases = loadKeyCases()
  assert.equal(cases.length, 81)
  assert.equal(checkKeyCases(cases).ok, true)
  const wrong = checkKeyCases(cases, { slugify, addressKey: (slug) => slug })
  assert.equal(wrong.ok, false)
  assert.match(wrong.message, /key cases fail/)
})

test('sample files: the same pick every time, at most the count', () => {
  const keys = Array.from({ length: 40 }, (_, i) => `addresses/v=2026-12-16.0/state=CA/county=06${String(i).padStart(3, '0')}/part-0.parquet`)
  const first = pickFiles(keys, 5, 7)
  assert.equal(first.length, 5)
  assert.deepEqual(first, pickFiles([...keys].reverse(), 5, 7))
  assert.equal(pickFiles(keys.slice(0, 3), 5, 7).length, 3)
  assert.notDeepEqual(first, pickFiles(keys, 5, 8))
})

// --- retention ---

test('retention: --keep 2 deletes all but the two newest', () => {
  const all = ['2026-09-17.0', '2026-10-21.0', '2026-11-18.0', '2026-12-16.0']
  assert.deepEqual(chooseDeletions(all, 2), ['2026-09-17.0', '2026-10-21.0'])
  assert.deepEqual(chooseDeletions(all, 1), ['2026-09-17.0', '2026-10-21.0', '2026-11-18.0'])
  assert.deepEqual(chooseDeletions(all, 9), [])
  assert.deepEqual(chooseDeletions(['2026-12-16.0', '2026-11-18.0'], 2), [])
  assert.deepEqual(chooseDeletions(['junk', '2026-12-16.0'], 1), [], 'names that are not releases stay')
  assert.deepEqual(chooseDeletions(['2026-11-18.0', '2026-12-16.0'], 1, ['2026-11-18.0']), [], 'the uploaded release is protected')
})

test('retention: the release that was live until this run is never deleted in the same run', () => {
  // 2026-11-18.0 was uploaded earlier but never went live; 2026-10-21.0 is what sites still read.
  const present = ['2026-10-21.0', '2026-11-18.0']
  assert.deepEqual(releasesToDelete(present, '2026-12-16.0', '2026-10-21.0', 2), [])
  assert.deepEqual(releasesToDelete(present, '2026-12-16.0', '2026-10-21.0', 1), ['2026-11-18.0'])
  // The next run, with 2026-12-16.0 live: the old one goes.
  assert.deepEqual(releasesToDelete([...present, '2026-12-16.0'], '2027-01-20.0', '2026-12-16.0', 2), ['2026-10-21.0', '2026-11-18.0'])
  // No live release yet (the first upload): only the plain rule applies.
  assert.deepEqual(releasesToDelete([], '2026-12-16.0', null, 2), [])
  // A forced rebuild of the live release deletes nothing it still needs.
  assert.deepEqual(releasesToDelete(['2026-11-18.0', '2026-12-16.0'], '2026-12-16.0', '2026-12-16.0', 1), ['2026-11-18.0'])
})

// --- option parsing ---

test('build options: defaults, a list, ALL, errors', () => {
  const one = parseBuildArgs(['--states', 'ca, nv'])
  assert.deepEqual(one.states, ['CA', 'NV'])
  assert.equal(one.release, 'latest')
  assert.equal(one.memory, DEFAULT_BUILD_OPTIONS.memory)
  assert.equal(one.threads, 3)
  assert.equal(one.onlyExtract, false)
  const all = parseBuildArgs(['--states', 'ALL', '--release', '2026-12-16.0', '--memory', '3GB', '--threads', '2', '--only', 'extract', '--force-extract', '--set-current', '--work', '/w', '--out', '/o'])
  assert.equal(all.states, 'ALL')
  assert.equal(all.release, '2026-12-16.0')
  assert.equal(all.memory, '3GB')
  assert.equal(all.threads, 2)
  assert.equal(all.onlyExtract && all.forceExtract && all.setCurrent, true)
  assert.equal(all.work, '/w')
  assert.equal(all.out, '/o')
  assert.throws(() => parseBuildArgs([]), /--states is required/)
  assert.throws(() => parseBuildArgs(['--states', 'CAL']), /two-letter/)
  assert.throws(() => parseBuildArgs(['--states', 'CA', '--release', 'yesterday']), /--release/)
  assert.throws(() => parseBuildArgs(['--states', 'CA', '--only', 'zips']), /--only/)
  assert.throws(() => parseBuildArgs(['--states', 'CA', '--threads', '0']), /--threads/)
  assert.throws(() => parseBuildArgs(['--states', 'CA', '--memory', 'lots']), /--memory/)
  assert.throws(() => parseBuildArgs(['--states', 'CA', '--nope']))
  assert.deepEqual(parseStates('DC,dc,VI'), ['DC', 'VI'])
})

test('refresh and upload options', () => {
  const refresh = parseRefreshArgs([])
  assert.equal(refresh.states, 'ALL')
  assert.equal(refresh.release, 'latest')
  assert.equal(refresh.keep, 2)
  assert.equal(refresh.dryRun || refresh.force, false)
  const set = parseRefreshArgs(['--states', 'DC,VI', '--keep', '3', '--dry-run', '--force'])
  assert.deepEqual(set.states, ['DC', 'VI'])
  assert.equal(set.keep, 3)
  assert.equal(set.dryRun && set.force, true)
  assert.throws(() => parseRefreshArgs(['--keep', '0']), /--keep/)
  const upload = parseUploadArgs([])
  assert.equal(upload.concurrency, 8)
  assert.equal(upload.release, null)
  assert.equal(parseUploadArgs(['--release', '2026-12-16.0', '--concurrency', '2', '--dry-run', '--set-current', '--from', '/x']).concurrency, 2)
  assert.throws(() => parseUploadArgs(['--concurrency', 'many']), /--concurrency/)
  assert.throws(() => parseUploadArgs(['--release', 'now']), /--release/)
})

test('extract marker: a list covers its own states, ALL covers everything', () => {
  const list = { release: 'R.1', rows: 3, states: ['CA', 'NV'] }
  assert.equal(markerCovers(null, 'R.1', 'ALL'), false)
  assert.equal(markerCovers({ ...list, release: 'R.0' }, 'R.1', ['CA']), false)
  assert.equal(markerCovers(list, 'R.1', ['CA']), true)
  assert.equal(markerCovers(list, 'R.1', ['CA', 'OR']), false)
  assert.equal(markerCovers(list, 'R.1', 'ALL'), false)
  assert.equal(markerCovers({ ...list, states: 'ALL' }, 'R.1', ['OR']), true)
})

test('json files: sorted keys, compact, a newline, the pointer keeps its other fields', () => {
  assert.equal(jsonText({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}\n')
  assert.equal(jsonText(new Map([['95610', 1], ['00501', 2]])), '{"00501":2,"95610":1}\n')
  assert.equal(jsonText({ n: 'é' }), '{"n":"é"}\n')
  assert.deepEqual(withAddressesRelease(null, 'R'), { acs: null, addresses: 'R', buildings: null, places: null })
  assert.deepEqual(withAddressesRelease({ addresses: 'old', acs: '2024', extra: 1 }, 'R'), { acs: '2024', addresses: 'R', buildings: null, places: null, extra: 1 })
})

// --- upload against the stand-in ---

test('upload: skips what is there, sends index.json last, sets the pointer only on request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'addr-upload-'))
  const from = join(dir, 'from')
  const root = join(dir, 'bucket')
  const release = '2026-12-16.0'
  const base = join(from, 'addresses', `v=${release}`)
  await mkdir(join(base, 'state=DC', 'county=11001'), { recursive: true })
  await mkdir(join(base, 'zips'), { recursive: true })
  await writeFile(join(base, 'index.json'), '{"v":1}\n')
  await writeFile(join(base, 'state=DC', 'manifest.json'), '{"v":1}\n')
  await writeFile(join(base, 'state=DC', 'county=11001', 'part-0.parquet'), Buffer.from([1, 2, 3, 4]))
  await writeFile(join(base, 'zips', 'zip3=200.json'), '{}\n')
  const standIn = await startStandIn({ root, port: 0 })
  try {
    const client = createS3Client({ endpoint: standIn.url, bucket: 'isotara-addresses', region: 'auto' })
    const quiet = () => {}
    assert.equal(releaseFiles(from, release).at(-1)?.key, `addresses/v=${release}/index.json`)
    const dry = await uploadRelease(client, { from, release: null, concurrency: 2, dryRun: true, setCurrent: true }, quiet)
    assert.equal(dry.uploaded, 0)
    assert.equal(dry.planned, 4)
    assert.equal((await client.list('addresses/')).objects.length, 0)
    const first = await uploadRelease(client, { from, release: null, concurrency: 2, dryRun: false, setCurrent: false }, quiet)
    assert.equal(first.uploaded, 4)
    assert.equal(first.skipped, 0)
    assert.equal(await client.head('current.json'), null, 'the pointer is not touched')
    assert.equal((await client.head(`addresses/v=${release}/state=DC/county=11001/part-0.parquet`))?.size, 4)
    const again = await uploadRelease(client, { from, release, concurrency: 2, dryRun: false, setCurrent: true }, quiet)
    assert.equal(again.uploaded, 0)
    assert.equal(again.skipped, 4)
    assert.equal(again.pointerSet, true)
    const pointer = JSON.parse(new TextDecoder().decode((await client.get('current.json'))?.bytes))
    assert.equal(pointer.addresses, release)
    await assert.rejects(uploadRelease(client, { from, release: '2020-01-01.0', concurrency: 1, dryRun: false, setCurrent: false }, quiet))
  } finally {
    await standIn.close()
    await rm(dir, { recursive: true, force: true })
  }
})
