// The reader on the real address files (a build of California, or the reference copy). Run with
//   npm run test:addresses
// against the folder named by ADDRESSES_FIXTURE_ROOT (default web/.data/addresses/bucket).

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { TestContext } from 'node:test'
import {
  addressKey,
  findAddress,
  lookupZip,
  resetAddressStore,
  resetAddressStoreStats,
  suggestAddresses,
} from '../../lib/listings/addresses/index.ts'
import { resetFooters } from '../../lib/listings/addresses/parquet.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'
import {
  fixtureRoot,
  installFetchLog,
  mean,
  median,
  requireStateFiles,
  sampleAddresses,
  spelledOut,
} from './support.ts'
import type { SampleRow } from './support.ts'

const STATE = 'CA'
const root = fixtureRoot()
const savedEnv = { endpoint: process.env.R2_ENDPOINT, account: process.env.R2_ACCOUNT_ID }
const log = installFetchLog()
let standIn: Awaited<ReturnType<typeof startStandIn>>
let sample: SampleRow[] = []

function useEndpoint(url: string): void {
  process.env.R2_ENDPOINT = url
  delete process.env.R2_ACCOUNT_ID
  delete process.env.R2_ACCESS_KEY_ID
  delete process.env.R2_SECRET_ACCESS_KEY
  delete process.env.R2_BUCKET
  resetAddressStore()
  resetAddressStoreStats()
}

before(async () => {
  requireStateFiles(root, STATE)
  standIn = await startStandIn({ root, port: 0 })
  useEndpoint(standIn.url)
  sample = await sampleAddresses(root, STATE, 200)
})

after(async () => {
  await standIn?.close()
  resetAddressStore()
  for (const [name, value] of [['R2_ENDPOINT', savedEnv.endpoint], ['R2_ACCOUNT_ID', savedEnv.account]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function lookup(row: SampleRow, slug = row.addressSlug) {
  return findAddress(STATE, row.citySlug, slug)
}

/** `count` rows spread over the sample, in a fixed order. */
function spread(rows: SampleRow[], count: number): SampleRow[] {
  const step = rows.length / count
  return Array.from({ length: Math.min(count, rows.length) }, (_unused, i) => rows[Math.floor(i * step)])
}

describe('exact lookups of sampled addresses', () => {
  test('the sample is 200 addresses over at least 30 counties', () => {
    assert.equal(sample.length, 200)
    assert.ok(new Set(sample.map((row) => row.fips)).size >= 30, `counties: ${new Set(sample.map((row) => row.fips)).size}`)
  })

  test('each one is found with the fields of its file row', async (t: TestContext) => {
    const missing: string[] = []
    for (const row of sample) {
      const hit = await lookup(row)
      if (!hit) {
        missing.push(`${row.citySlug}/${row.addressSlug}`)
        continue
      }
      assert.equal(hit.state, STATE)
      assert.equal(hit.citySlug, row.citySlug)
      assert.equal(hit.key, row.key)
      assert.equal(hit.number, row.number)
      assert.equal(hit.street, row.street)
      assert.equal(hit.addressLine, `${row.number} ${row.street}`)
      assert.equal(hit.addressSlug, row.addressSlug)
      assert.equal(hit.zip, row.zip)
      assert.equal(hit.lat, row.lat_e6 / 1e6)
      assert.equal(hit.lon, row.lon_e6 / 1e6)
      assert.equal(hit.units, row.units)
      assert.equal(hit.countyFips, row.fips)
      assert.ok(hit.county.length > 0)
      assert.equal(hit.tractGeoid, row.tract6 === '' ? null : `${row.fips}${row.tract6}`)
      assert.equal(hit.src, row.src)
      assert.ok(hit.city.length > 0)
    }
    assert.deepEqual(missing, [], `${missing.length} of ${sample.length} not found`)
    t.diagnostic(`found ${sample.length} of ${sample.length}; counties ${new Set(sample.map((row) => row.fips)).size}`)
  })

  test('with footers warm: at most 1.25 requests per lookup on average and one row group per file', async (t: TestContext) => {
    // The previous test warmed the pointer, the manifest and the footers of every file in the sample.
    const requests: number[] = []
    let worst = 0
    for (const row of sample) {
      log.clear()
      const hit = await lookup(row)
      assert.ok(hit)
      requests.push(log.entries.length)
      const perFile = new Map<string, number>()
      for (const entry of log.entries) perFile.set(entry.url, (perFile.get(entry.url) ?? 0) + 1)
      for (const [url, count] of perFile) {
        assert.ok(count <= 1, `${count} reads of ${url} for ${row.citySlug}/${row.addressSlug}`)
        assert.match(url, /\.parquet$/, 'a warm lookup reads only address files')
      }
      worst = Math.max(worst, ...perFile.values(), 0)
    }
    const average = mean(requests)
    t.diagnostic(`mean requests per warm lookup ${average.toFixed(3)}, max ${Math.max(...requests)}, most reads of one file ${worst}`)
    assert.ok(average <= 1.25, `mean requests ${average}`)
  })

  test('a differently spelled slug finds the same address', async (t: TestContext) => {
    let tried = 0
    for (const row of sample) {
      const alt = spelledOut(row.addressSlug, row.key, addressKey)
      if (alt === null || alt === row.addressSlug) continue
      tried++
      const hit = await lookup(row, alt)
      assert.ok(hit, `${row.citySlug}/${alt} (for ${row.addressSlug})`)
      assert.equal(hit.key, row.key)
      assert.equal(hit.addressSlug, row.addressSlug, 'the URL slug stays the plain one')
      assert.equal(hit.countyFips, row.fips)
    }
    t.diagnostic(`${tried} of ${sample.length} sampled addresses have a spelled-out form`)
    assert.ok(tried >= 20, `only ${tried} sampled addresses have another spelling`)
  })

  test('findAddress CA citrus-heights 7501-sunrise-blvd: ZIP 95610 and 48 units', async () => {
    const hit = await findAddress('CA', 'citrus-heights', '7501-sunrise-blvd')
    assert.ok(hit)
    assert.equal(hit.zip, '95610')
    assert.equal(hit.units, 48)
    assert.equal(hit.city, 'Citrus Heights')
    assert.equal(hit.county, 'Sacramento County')
    assert.equal(hit.countyFips, '06067')
  })

  test('addresses that are not in the files are not found', async () => {
    assert.equal(await findAddress('CA', 'citrus-heights', '99999-nowhere-st'), null)
    assert.equal(await findAddress('CA', 'no-such-city', '1-main-st'), null)
  })
})

function typedTwo(row: SampleRow): string {
  return `${row.number} ${row.street.slice(0, 2)}`
}

function typedFull(row: SampleRow): string {
  return `${row.number} ${row.street}`
}

async function rankedIn(place: { state: string; citySlug: string } | { zip: string }, text: string, row: SampleRow): Promise<boolean> {
  const hits = await suggestAddresses(place, text, 8)
  return hits.slice(0, 8).some((hit) => hit.citySlug === row.citySlug && hit.key === row.key && hit.countyFips === row.fips)
}

describe('suggestions', () => {
  const sixty = (): SampleRow[] => spread(sample, 60)

  test('city as the place: number and two letters of the street, first 8 (at least 55 of 60)', async (t: TestContext) => {
    let ok = 0
    const misses: string[] = []
    for (const row of sixty()) {
      if (await rankedIn({ state: STATE, citySlug: row.citySlug }, typedTwo(row), row)) ok++
      else misses.push(`${typedTwo(row)} (${row.citySlug})`)
    }
    t.diagnostic(`city, number and two letters: ${ok} of 60. Misses: ${misses.join('; ')}`)
    assert.ok(ok >= 55, `${ok} of 60; misses: ${misses.join('; ')}`)
  })

  test('city as the place: the full street, first 8 (60 of 60)', async (t: TestContext) => {
    let ok = 0
    const misses: string[] = []
    for (const row of sixty()) {
      if (await rankedIn({ state: STATE, citySlug: row.citySlug }, typedFull(row), row)) ok++
      else misses.push(`${typedFull(row)} (${row.citySlug})`)
    }
    t.diagnostic(`city, full street: ${ok} of 60. Misses: ${misses.join('; ')}`)
    assert.equal(ok, 60, `${ok} of 60; misses: ${misses.join('; ')}`)
  })

  test('ZIP as the place: number and two letters, first 8 (at least 55 of 60)', async (t: TestContext) => {
    let ok = 0
    const misses: string[] = []
    for (const row of spread(sample.filter((candidate) => candidate.zip !== ''), 60)) {
      if (await rankedIn({ zip: row.zip }, typedTwo(row), row)) ok++
      else misses.push(`${typedTwo(row)} (${row.zip}, ${row.citySlug})`)
    }
    t.diagnostic(`ZIP, number and two letters: ${ok} of 60. Misses: ${misses.join('; ')}`)
    assert.ok(ok >= 55, `${ok} of 60; misses: ${misses.join('; ')}`)
  })

  test('ZIP as the place: the full street, first 8 (60 of 60)', async (t: TestContext) => {
    let ok = 0
    const misses: string[] = []
    for (const row of spread(sample.filter((candidate) => candidate.zip !== ''), 60)) {
      if (await rankedIn({ zip: row.zip }, typedFull(row), row)) ok++
      else misses.push(`${typedFull(row)} (${row.zip}, ${row.citySlug})`)
    }
    t.diagnostic(`ZIP, full street: ${ok} of 60. Misses: ${misses.join('; ')}`)
    assert.equal(ok, 60, `${ok} of 60; misses: ${misses.join('; ')}`)
  })
})

describe('the ZIP reference', () => {
  test('96815 is Honolulu, HI', async () => {
    const zip = await lookupZip('96815')
    assert.ok(zip)
    assert.equal(zip.state, 'HI')
    assert.equal(zip.cities[0].name, 'Honolulu')
    assert.equal(zip.county, 'Honolulu County')
  })

  test('03243 is Hill, NH', async () => {
    const zip = await lookupZip('03243')
    assert.ok(zip)
    assert.equal(zip.state, 'NH')
    assert.equal(zip.cities[0].name, 'Hill')
  })

  test('95610 has Citrus Heights first', async () => {
    const zip = await lookupZip('95610')
    assert.ok(zip)
    assert.equal(zip.state, 'CA')
    assert.equal(zip.cities[0].name, 'Citrus Heights')
    assert.equal(zip.cities[0].slug, 'citrus-heights')
  })

  test('an unknown ZIP gives null', async () => {
    assert.equal(await lookupZip('00000'), null)
    assert.equal(await lookupZip('99999'), null)
  })
})

describe('time with the latency of R2 (230 ms plus 0.25 ms per KB)', () => {
  let slow: Awaited<ReturnType<typeof startStandIn>>

  before(async () => {
    slow = await startStandIn({ root, port: 0, latency: 'r2' })
    useEndpoint(slow.url)
  })

  after(async () => {
    await slow?.close()
    useEndpoint(standIn.url)
  })

  async function timed(row: SampleRow): Promise<number> {
    const started = performance.now()
    const hit = await lookup(row)
    const took = performance.now() - started
    assert.ok(hit, `${row.citySlug}/${row.addressSlug}`)
    return took
  }

  test('30 warm exact lookups: median under 330 ms', async (t: TestContext) => {
    const rows = spread(sample, 30)
    for (const row of rows) await lookup(row)
    const times: number[] = []
    for (const row of rows) times.push(await timed(row))
    const middle = median(times)
    t.diagnostic(`warm: median ${middle.toFixed(0)} ms, max ${Math.max(...times).toFixed(0)} ms`)
    assert.ok(middle < 330, `median ${middle} ms`)
  })

  test('first touch of the county file (footer cache cleared, pointer and manifest warm): median under 750 ms', async (t: TestContext) => {
    const seen = new Set<string>()
    const distinct = sample.filter((row) => !seen.has(row.fips) && seen.add(row.fips))
    const rows = spread(distinct, 10)
    assert.equal(new Set(rows.map((row) => row.fips)).size, 10, '10 different county files')
    await lookup(rows[0]) // reads the pointer and the manifest
    const times: number[] = []
    for (const row of rows) {
      resetFooters()
      times.push(await timed(row))
    }
    const middle = median(times)
    t.diagnostic(`first touch of the county file: median ${middle.toFixed(0)} ms, times ${times.map((time) => time.toFixed(0)).join(' ')}`)
    assert.ok(middle < 750, `median ${middle} ms`)
  })

  test('first lookup of a new process (after resetAddressStore): median under 1,100 ms', async (t: TestContext) => {
    const rows = spread(sample.slice(3), 10)
    const times: number[] = []
    for (const row of rows) {
      resetAddressStore()
      times.push(await timed(row))
    }
    const middle = median(times)
    t.diagnostic(`first lookup of a new process: median ${middle.toFixed(0)} ms, times ${times.map((time) => time.toFixed(0)).join(' ')}`)
    assert.ok(middle < 1100, `median ${middle} ms`)
  })
})
