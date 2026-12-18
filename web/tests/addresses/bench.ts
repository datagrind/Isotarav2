// Benchmark of the address reader.
//
//   node tests/addresses/bench.ts [--n 300] [--latency r2|none] [--remote] [--state CA]
//
// Samples addresses from the files of ADDRESSES_FIXTURE_ROOT (default web/.data/addresses/bucket),
// then looks them up and asks for suggestions through the reader and prints one table. By default
// it starts its own stand-in on that folder with the chosen latency (default r2); with --remote it
// reads the bucket of the R2_* environment variables instead (the folder is then only used to draw
// the sample, so it must hold the same release).

import { parseArgs } from 'node:util'
import {
  addressStoreStats,
  findAddress,
  resetAddressStore,
  resetAddressStoreStats,
  suggestAddresses,
} from '../../lib/listings/addresses/index.ts'
import { resetFooters } from '../../lib/listings/addresses/parquet.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'
import { fixtureRoot, mean, median, percentile, requireStateFiles, sampleAddresses } from './support.ts'
import type { SampleRow } from './support.ts'

const { values } = parseArgs({
  options: {
    n: { type: 'string', default: '300' },
    latency: { type: 'string', default: 'r2' },
    remote: { type: 'boolean', default: false },
    state: { type: 'string', default: 'CA' },
  },
})
const count = Number(values.n)
if (!Number.isInteger(count) || count < 1) throw new Error('--n must be a positive integer.')
if (values.latency !== 'r2' && values.latency !== 'none') throw new Error('--latency must be r2 or none.')
const latency = values.latency
const state = String(values.state).toUpperCase()
const root = fixtureRoot()

interface Result {
  name: string
  requests: number[]
  bytes: number[]
  ms: number[]
  found: number
}

async function measure(name: string, rows: SampleRow[], run: (row: SampleRow) => Promise<boolean>, before?: () => void): Promise<Result> {
  const result: Result = { name, requests: [], bytes: [], ms: [], found: 0 }
  for (const row of rows) {
    before?.()
    resetAddressStoreStats()
    const started = performance.now()
    const ok = await run(row)
    result.ms.push(performance.now() - started)
    const stats = addressStoreStats()
    result.requests.push(stats.requests)
    result.bytes.push(stats.bytes)
    if (ok) result.found++
  }
  return result
}

const f = (value: number, digits = 1): string => value.toFixed(digits)

function row(columns: string[], widths: number[]): string {
  return columns.map((text, i) => (i === 0 ? text.padEnd(widths[i]) : text.padStart(widths[i]))).join('  ')
}

async function main(): Promise<void> {
  requireStateFiles(root, state)
  let standIn: Awaited<ReturnType<typeof startStandIn>> | null = null
  if (!values.remote) {
    standIn = await startStandIn({ root, port: 0, latency })
    process.env.R2_ENDPOINT = standIn.url
    for (const name of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) delete process.env[name]
  } else if (!process.env.R2_ENDPOINT && !process.env.R2_ACCOUNT_ID) {
    throw new Error('--remote needs R2_ENDPOINT or R2_ACCOUNT_ID (and the R2 keys) in the environment.')
  }
  try {
    const sample = await sampleAddresses(root, state, count)
    const target = values.remote ? 'the bucket of the R2_* variables' : `a stand-in on ${root} (latency ${latency})`
    console.log(`Address reader benchmark: ${sample.length} addresses of ${state} over ${new Set(sample.map((r) => r.fips)).size} counties, through ${target}.`)

    resetAddressStore()
    const started = performance.now()
    const totals = { requests: 0, bytes: 0 }
    const results: Result[] = []
    let lookups = 0
    const addTotals = (result: Result): void => {
      lookups += result.ms.length
      totals.requests += result.requests.reduce((a, b) => a + b, 0)
      totals.bytes += result.bytes.reduce((a, b) => a + b, 0)
    }

    // The pointer, the manifest and the footers of the sampled files are read first and not measured.
    const exact = (r: SampleRow): Promise<boolean> => findAddress(state, r.citySlug, r.addressSlug).then((hit) => hit?.key === r.key)
    const warmup = await measure('warm-up', sample, exact)
    addTotals(warmup)

    const cached = await measure('exact, footer cached', sample, exact)

    const place = (r: SampleRow) => ({ state, citySlug: r.citySlug })
    const ranked = async (r: SampleRow, text: string): Promise<boolean> =>
      (await suggestAddresses(place(r), text, 8)).some((hit) => hit.key === r.key && hit.citySlug === r.citySlug && hit.countyFips === r.fips)
    const numberOnly = await measure('suggest: number only', sample, (r) => ranked(r, r.number))
    const twoLetters = await measure('suggest: number and two letters', sample, (r) => ranked(r, `${r.number} ${r.street.slice(0, 2)}`))
    const fullStreet = await measure('suggest: full street', sample, (r) => ranked(r, `${r.number} ${r.street}`))
    // Last, because it empties the footer cache: the pointer and the manifest stay, the footer of
    // the file is forgotten before each lookup.
    const firstTouch = await measure('exact, first touch of the file', sample, exact, () => resetFooters())
    results.push(cached, firstTouch, numberOnly, twoLetters, fullStreet)
    for (const result of results) addTotals(result)

    const header = ['scenario', 'n', 'req mean', 'req max', 'KB mean', 'ms median', 'ms p95', 'found']
    const body = results.map((r) => [
      r.name,
      String(r.ms.length),
      f(mean(r.requests), 2),
      String(Math.max(...r.requests)),
      f(mean(r.bytes) / 1024),
      f(median(r.ms), 0),
      f(percentile(r.ms, 95), 0),
      `${r.found}/${r.ms.length}`,
    ])
    const widths = header.map((h, i) => Math.max(h.length, ...body.map((line) => line[i].length)))
    console.log()
    console.log(row(header, widths))
    console.log(widths.map((w) => '-'.repeat(w)).join('  '))
    for (const line of body) console.log(row(line, widths))
    console.log()
    const seconds = (performance.now() - started) / 1000
    console.log(
      `Totals: ${lookups} reader calls (including ${warmup.ms.length} warm-up lookups), ${totals.requests} storage requests, ` +
        `${f(totals.bytes / 1024 / 1024, 1)} MB received, ${f(seconds, 1)} s.`,
    )
    console.log('"suggest" found = the address is among the first 8 suggestions (city as the place; footers and pointer cached).')
  } finally {
    await standIn?.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
