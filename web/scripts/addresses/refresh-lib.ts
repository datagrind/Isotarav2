// The monthly refresh: find the newest Overture release, build it, check it against the live one,
// upload it, switch the pointer, delete old releases. refresh.ts calls runRefresh().

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DuckDBInstance } from '@duckdb/node-api'
import { addressKey } from '../../lib/listings/addresses/key.ts'
import type { S3Client } from '../../lib/listings/addresses/s3.ts'
import { slugify } from '../../lib/listings/slug.ts'
import { runBuild } from './build-lib.ts'
import type { BuildOptions } from './build-lib.ts'
import { parseStates } from './build-lib.ts'
import { DEFAULT_OUT, DEFAULT_WORK, WEB_ROOT, compareReleases, formatBytes, isReleaseName, latestOvertureRelease } from './common.ts'
import { readCurrent, setCurrentRelease, uploadRelease } from './upload-lib.ts'

export const REFRESH_USAGE = `Usage: node scripts/addresses/refresh.ts [--states ALL] [--release latest] [--work DIR] [--out DIR]
         [--keep 2] [--dry-run] [--force]`

export const MAX_LOSS_PERCENT = 5
export const MIN_SAMPLE_PERCENT = 95
export const SAMPLE_SIZE = 200
export const SAMPLE_FILES = 5
export const SAMPLE_SEED = 20261216

export interface RefreshOptions {
  states: 'ALL' | string[]
  release: string
  work: string
  out: string
  keep: number
  dryRun: boolean
  force: boolean
}

export function parseRefreshArgs(argv: string[]): RefreshOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      states: { type: 'string', default: 'ALL' },
      release: { type: 'string', default: 'latest' },
      work: { type: 'string' },
      out: { type: 'string' },
      keep: { type: 'string', default: '2' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.release !== 'latest' && !isReleaseName(values.release as string)) {
    throw new Error(`--release must be "latest" or a release name such as 2026-12-16.0, got "${values.release}".`)
  }
  const keep = Number(values.keep)
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`--keep must be an integer of at least 1, got "${values.keep}".`)
  return {
    states: parseStates(values.states as string),
    release: values.release as string,
    work: values.work ?? DEFAULT_WORK,
    out: values.out ?? DEFAULT_OUT,
    keep,
    dryRun: values['dry-run'] as boolean,
    force: values.force as boolean,
  }
}

// --- The checks (pure) ----------------------------------------------------------------------

export interface CheckOutcome {
  name: string
  ok: boolean
  message: string
}

/** State to number of addresses, from an index.json. */
export function addressesByState(index: { states?: Record<string, { addresses?: number }> }): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [state, entry] of Object.entries(index.states ?? {})) out[state] = Number(entry.addresses ?? 0)
  return out
}

/** Every state that had addresses in the live release still has some. */
export function checkStatesPresent(live: Record<string, number>, next: Record<string, number>): CheckOutcome {
  const lost = Object.keys(live)
    .filter((state) => live[state] > 0 && !(next[state] > 0))
    .sort()
  return lost.length === 0
    ? { name: 'states-present', ok: true, message: 'every state that had addresses still has some' }
    : { name: 'states-present', ok: false, message: `${lost.length} state(s) have no address any more: ${lost.join(', ')}` }
}

/** No state lost more than `maxPercent` of its addresses (exactly that much passes). */
export function checkStateLoss(live: Record<string, number>, next: Record<string, number>, maxPercent = MAX_LOSS_PERCENT): CheckOutcome {
  const bad: string[] = []
  for (const state of Object.keys(live).sort()) {
    const before = live[state]
    const after = next[state] ?? 0
    if (before > 0 && after > 0 && after * 100 < before * (100 - maxPercent)) {
      bad.push(`${state} ${before} -> ${after} (-${(((before - after) / before) * 100).toFixed(1)}%)`)
    }
  }
  return bad.length === 0
    ? { name: 'state-loss', ok: true, message: `no state lost more than ${maxPercent}%` }
    : { name: 'state-loss', ok: false, message: `more than ${maxPercent}% lost: ${bad.join('; ')}` }
}

/** At least `minPercent` of the sampled live addresses are in the new build (exactly that much passes). */
export function checkSample(found: number, total: number, minPercent = MIN_SAMPLE_PERCENT): CheckOutcome {
  if (total === 0) return { name: 'sample', ok: false, message: 'the live release gave no address to sample' }
  const percent = ((found / total) * 100).toFixed(1)
  return found * 100 >= total * minPercent
    ? { name: 'sample', ok: true, message: `${found} of ${total} sampled addresses are in the new build (${percent}%)` }
    : { name: 'sample', ok: false, message: `only ${found} of ${total} sampled addresses are in the new build (${percent}%, at least ${minPercent}% needed)` }
}

export interface KeyCase {
  text: string
  slug: string
  key: string
}

/** The shared cases of the address key rule, run through the given functions. */
export function checkKeyCases(
  cases: readonly KeyCase[],
  functions: { slugify: (text: string) => string; addressKey: (slug: string) => string } = { slugify, addressKey },
): CheckOutcome {
  const bad = cases.filter((c) => {
    const slug = functions.slugify(c.text)
    return slug !== c.slug || functions.addressKey(slug) !== c.key
  })
  return bad.length === 0
    ? { name: 'key-cases', ok: true, message: `${cases.length} of ${cases.length} key cases pass` }
    : { name: 'key-cases', ok: false, message: `${bad.length} of ${cases.length} key cases fail, the first is "${bad[0].text}"` }
}

export function loadKeyCases(): KeyCase[] {
  return JSON.parse(readFileSync(join(WEB_ROOT, 'tests/fixtures/address-keys.json'), 'utf8')) as KeyCase[]
}

// --- Choosing files and releases (pure) -----------------------------------------------------

/** A small deterministic generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Up to `count` of the keys, picked with a fixed seed; the same keys give the same pick. */
export function pickFiles(keys: readonly string[], count: number, seed: number): string[] {
  const pool = [...keys].sort()
  const random = seededRandom(seed)
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, count).sort()
}

/**
 * The releases to delete: everything but the newest `keep`, and never `protect` (the release just
 * uploaded). Names that are not releases are never deleted.
 */
export function chooseDeletions(releases: readonly string[], keep: number, protect: readonly string[] = []): string[] {
  const sorted = releases.filter(isReleaseName).sort(compareReleases)
  const kept = new Set([...sorted.slice(Math.max(0, sorted.length - keep)), ...protect])
  return sorted.filter((release) => !kept.has(release))
}

/**
 * What a refresh deletes after it switched the pointer from `liveBefore` to `uploaded`. The
 * release that was live until a moment ago is never deleted in the same run, whatever `keep`
 * says: running sites keep reading it until their copy of the pointer expires. It goes in a
 * later run, once it is neither live nor among the newest `keep`.
 */
export function releasesToDelete(present: readonly string[], uploaded: string, liveBefore: string | null, keep: number): string[] {
  const protect = liveBefore === null ? [uploaded] : [uploaded, liveBefore]
  return chooseDeletions([...new Set([...present, uploaded])], keep, protect)
}

// --- The sample -----------------------------------------------------------------------------

export class RefreshCheckError extends Error {
  outcome: CheckOutcome
  constructor(outcome: CheckOutcome) {
    super(`Check "${outcome.name}" failed: ${outcome.message}. Nothing was uploaded or switched.`)
    this.name = 'RefreshCheckError'
    this.outcome = outcome
  }
}

/** Addresses sampled from up to 5 county files of the live release, as [state, k]. */
async function sampleLive(client: S3Client, liveRelease: string, work: string): Promise<[string, string][]> {
  const prefix = `addresses/v=${liveRelease}/`
  const listed = await client.list(prefix)
  const files = pickFiles(
    listed.objects.map((o) => o.key).filter((key) => /\/state=[A-Z]{2}\/county=\d{5}\/[^/]+\.parquet$/.test(key)),
    SAMPLE_FILES,
    SAMPLE_SEED,
  )
  const dir = join(work, 'tmp', 'sample')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const instance = await DuckDBInstance.create(':memory:')
  const conn = await instance.connect()
  const samples: [string, string][] = []
  try {
    for (let i = 0; i < files.length; i += 1) {
      const object = await client.get(files[i])
      if (!object) continue
      const path = join(dir, `sample-${i}.parquet`)
      writeFileSync(path, object.bytes)
      const quota = Math.ceil((SAMPLE_SIZE - samples.length) / (files.length - i))
      const state = /\/state=([A-Z]{2})\//.exec(files[i])?.[1] as string
      const rows = (await conn.runAndReadAll(
        `SELECT k FROM read_parquet('${path.replaceAll("'", "''")}') ORDER BY hash(k || '${SAMPLE_SEED}'), k LIMIT ${quota}`,
      )).getRowsJS()
      for (const [k] of rows) samples.push([state, k as string])
      rmSync(path, { force: true })
    }
  } finally {
    conn.closeSync()
    rmSync(dir, { recursive: true, force: true })
  }
  return samples
}

/** How many of the samples are in the new build under the same state and key. */
async function countPresent(out: string, release: string, samples: [string, string][]): Promise<number> {
  const instance = await DuckDBInstance.create(':memory:')
  const conn = await instance.connect()
  let found = 0
  try {
    const states = [...new Set(samples.map(([state]) => state))]
    for (const state of states) {
      const dir = join(out, 'addresses', `v=${release}`, `state=${state}`)
      const counties = existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('county=')) : []
      if (counties.length === 0) continue
      const list = counties.map((county) => `'${join(dir, county, 'part-0.parquet').replaceAll("'", "''")}'`).join(', ')
      await conn.run('CREATE OR REPLACE TEMP TABLE s (k VARCHAR)')
      const keys = samples.filter(([s]) => s === state).map(([, k]) => k)
      const appender = await conn.createAppender('s')
      for (const k of keys) {
        appender.appendVarchar(k)
        appender.endRow()
      }
      appender.closeSync()
      const result = await conn.runAndReadAll(`SELECT count(DISTINCT s.k) FROM s JOIN read_parquet([${list}]) p ON p.k = s.k`)
      found += Number(result.getRowsJS()[0][0])
    }
  } finally {
    conn.closeSync()
  }
  return found
}

// --- The refresh ----------------------------------------------------------------------------

export interface RefreshResult {
  release: string
  alreadyLive: boolean
  deleted: string[]
}

export async function runRefresh(
  client: S3Client,
  options: RefreshOptions,
  log: (line: string) => void = console.log,
  buildFn: (options: BuildOptions) => Promise<unknown> = (o) => runBuild(o, log),
): Promise<RefreshResult> {
  const work = resolve(options.work)
  const out = resolve(options.out)
  const step = (n: number, text: string) => log(`[${n}/6] ${text}`)

  // 1. the newest release and the live one
  const newest = options.release === 'latest' ? await latestOvertureRelease() : options.release
  const current = await readCurrent(client)
  const live = typeof current?.addresses === 'string' ? current.addresses : null
  if (live === newest && !options.force) {
    step(1, `release ${newest} is already live; nothing to do (--force builds it again)`)
    return { release: newest, alreadyLive: true, deleted: [] }
  }
  step(1, `newest release ${newest}; live release ${live ?? 'none'}`)

  // 2. build
  const started = Date.now()
  await buildFn({
    states: options.states,
    release: newest,
    work,
    out,
    memory: '4GB',
    threads: 3,
    onlyExtract: false,
    forceExtract: false,
    setCurrent: false,
    noCurrent: true,
  })
  step(2, `built ${newest} into ${out} in ${((Date.now() - started) / 1000).toFixed(0)}s`)

  // 3. checks
  const nextIndex = JSON.parse(readFileSync(join(out, 'addresses', `v=${newest}`, 'index.json'), 'utf8')) as Parameters<typeof addressesByState>[0]
  const next = addressesByState(nextIndex)
  const outcomes: CheckOutcome[] = []
  const settle = (outcome: CheckOutcome) => {
    outcomes.push(outcome)
    if (!outcome.ok) throw new RefreshCheckError(outcome)
  }
  settle(checkKeyCases(loadKeyCases()))
  if (live) {
    const indexObject = await client.get(`addresses/v=${live}/index.json`)
    if (!indexObject) throw new RefreshCheckError({ name: 'live-index', ok: false, message: `the live release ${live} has no index.json in the bucket` })
    const liveCounts = addressesByState(JSON.parse(new TextDecoder().decode(indexObject.bytes)))
    settle(checkStatesPresent(liveCounts, next))
    settle(checkStateLoss(liveCounts, next))
    const samples = await sampleLive(client, live, work)
    settle(checkSample(await countPresent(out, newest, samples), samples.length))
  }
  step(3, `checks passed: ${outcomes.map((o) => o.message).join('; ')}${live ? '' : ' (no live release to compare with)'}`)

  // 4. upload
  const upload = await uploadRelease(client, { from: out, release: newest, concurrency: 8, dryRun: options.dryRun, setCurrent: false }, () => {})
  step(
    4,
    options.dryRun
      ? `dry run: would upload ${upload.planned} files (${formatBytes(upload.plannedBytes)}) of ${newest}, skip ${upload.skipped}`
      : `uploaded ${upload.uploaded} files, skipped ${upload.skipped}, ${formatBytes(upload.bytes)}`,
  )

  // 5. the pointer
  if (options.dryRun) step(5, `dry run: would set current.json to ${newest}`)
  else {
    await setCurrentRelease(client, newest)
    step(5, `current.json now points to ${newest}`)
  }

  // 6. old releases
  const prefixes = (await client.list('addresses/', { delimiter: '/' })).prefixes
  const present = prefixes.map((p) => /^addresses\/v=(.+)\/$/.exec(p)?.[1]).filter((name): name is string => Boolean(name))
  const deleted = releasesToDelete(present, newest, live, options.keep)
  if (options.dryRun) {
    step(6, deleted.length > 0 ? `dry run: would delete ${deleted.join(', ')}` : 'dry run: no old release to delete')
  } else {
    for (const release of deleted) {
      const objects = (await client.list(`addresses/v=${release}/`)).objects
      let next = 0
      const worker = async () => {
        while (next < objects.length) {
          const object = objects[next]
          next += 1
          await client.delete(object.key)
        }
      }
      await Promise.all(Array.from({ length: Math.min(8, objects.length) }, worker))
    }
    step(6, deleted.length > 0 ? `deleted ${deleted.join(', ')}; kept the newest ${options.keep}` : `no old release to delete (keeping the newest ${options.keep})`)
  }
  return { release: newest, alreadyLive: false, deleted }
}
