// Shared by the tests on the real address files and by the benchmark: where the files are, a
// sample of addresses read straight from them with DuckDB (fixed seed), a log of the requests the
// reader sends, and a few numbers helpers. Not a test file.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DuckDBInstance } from '@duckdb/node-api'
import { wordPairs } from '../../lib/listings/addresses/key.ts'
import { slugify } from '../../lib/listings/slug.ts'

export const DEFAULT_FIXTURE_ROOT = fileURLToPath(new URL('../../.data/addresses/bucket', import.meta.url))

/** The bucket folder: ADDRESSES_FIXTURE_ROOT or web/.data/addresses/bucket. */
export function fixtureRoot(): string {
  const given = process.env.ADDRESSES_FIXTURE_ROOT?.trim()
  return resolve(given ? given : DEFAULT_FIXTURE_ROOT)
}

export interface StateFiles {
  release: string
  /** county code to file path */
  files: Map<string, string>
}

/** The release of current.json and the county files of a state in `root`; null when there are none. */
export function stateFiles(root: string, state: string): StateFiles | null {
  try {
    const current = JSON.parse(readFileSync(join(root, 'current.json'), 'utf8')) as { addresses?: string | null }
    if (!current.addresses) return null
    const base = join(root, 'addresses', `v=${current.addresses}`, `state=${state}`)
    const files = new Map<string, string>()
    for (const name of readdirSync(base).sort()) {
      const match = /^county=(\d{5})$/.exec(name)
      const file = match ? join(base, name, 'part-0.parquet') : null
      if (match && file && existsSync(file)) files.set(match[1], file)
    }
    return files.size > 0 ? { release: current.addresses, files } : null
  } catch {
    return null
  }
}

/** Throws the one-line message the tests fail with when the folder has no files of the state. */
export function requireStateFiles(root: string, state = 'CA'): StateFiles {
  const found = stateFiles(root, state)
  if (!found) throw new Error(`No address files in ${root}. Build them with: npm run addresses:build -- --states ${state}`)
  return found
}

export interface SampleRow {
  state: string
  fips: string
  citySlug: string
  /** Address key without the city. */
  key: string
  /** The URL slug of the bare page: slugify(number + ' ' + street). */
  addressSlug: string
  number: string
  street: string
  zip: string
  lat_e6: number
  lon_e6: number
  units: number
  tract6: string
  src: string
}

function quote(text: string): string {
  return `'${text.replace(/'/g, "''")}'`
}

/**
 * `n` addresses read from the files of `state`: a fixed number per county (ceil(n / 50)), counties
 * in a fixed pseudo-random order, rows in a fixed pseudo-random order. The same folder always gives
 * the same sample.
 */
export async function sampleAddresses(root: string, state: string, n: number, seed = 'isotara-p2'): Promise<SampleRow[]> {
  const found = requireStateFiles(root, state)
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  try {
    const perCounty = Math.ceil(n / 50)
    const order = await connection.runAndReadAll(
      `SELECT c FROM (VALUES ${[...found.files.keys()].map((fips) => `(${quote(fips)})`).join(',')}) t(c) ORDER BY hash(c || ${quote(seed)}), c`,
    )
    const counties = order.getRowObjectsJson().map((row) => String(row.c))
    const out: SampleRow[] = []
    for (const fips of counties) {
      if (out.length >= n) break
      const file = found.files.get(fips) as string
      const result = await connection.runAndReadAll(
        `SELECT k, number, street, zip, lat_e6, lon_e6, units, tract6, src FROM read_parquet(${quote(file)})
         ORDER BY hash(k || ${quote(seed)}), k LIMIT ${Math.min(perCounty, n - out.length)}`,
      )
      for (const row of result.getRowObjectsJson()) {
        const k = String(row.k)
        const slash = k.indexOf('/')
        out.push({
          state,
          fips,
          citySlug: k.slice(0, slash),
          key: k.slice(slash + 1),
          addressSlug: slugify(`${row.number} ${row.street}`),
          number: String(row.number),
          street: String(row.street),
          zip: String(row.zip),
          lat_e6: Number(row.lat_e6),
          lon_e6: Number(row.lon_e6),
          units: Number(row.units),
          tract6: String(row.tract6),
          src: String(row.src),
        })
      }
    }
    return out
  } finally {
    connection.closeSync()
    instance.closeSync()
  }
}

let spelledTable: Map<string, string> | null = null

/** short word to the longest long word of the key table that shortens to it. */
function spelledWords(): Map<string, string> {
  if (spelledTable) return spelledTable
  const longest = new Map<string, string>()
  for (const [long, short] of wordPairs()) {
    const current = longest.get(short)
    if (long !== short && (current === undefined || long.length > current.length)) longest.set(short, long)
  }
  spelledTable = longest
  return longest
}

/** The slug with every short word of the key table spelled out ("blvd" to "boulevard"); null when nothing changes or the key would differ. */
export function spelledOut(addressSlug: string, key: string, addressKeyOf: (slug: string) => string): string | null {
  const words = spelledWords()
  let changed = false
  const parts = addressSlug.split('-').map((part) => {
    const long = words.get(part)
    if (long === undefined) return part
    changed = true
    return long
  })
  if (!changed) return null
  const alt = parts.join('-')
  return addressKeyOf(alt) === key ? alt : null
}

export interface RequestLogEntry {
  url: string
  range: string | null
}

/**
 * Wraps the global fetch (once) to record every request the reader sends. Install it before the
 * reader creates its client (call resetAddressStore() afterwards).
 */
export function installFetchLog(): { entries: RequestLogEntry[]; clear(): void } {
  const entries: RequestLogEntry[] = []
  const original = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    entries.push({ url: String(input instanceof Request ? input.url : input), range: headers.get('range') })
    return original(input, init)
  }) as typeof fetch
  return { entries, clear: () => void (entries.length = 0) }
}

export function median(values: number[]): number {
  return percentile(values, 50)
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
}

export function mean(values: number[]): number {
  return values.length === 0 ? Number.NaN : values.reduce((sum, value) => sum + value, 0) / values.length
}
