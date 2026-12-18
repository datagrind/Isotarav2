// Builds the Census tract statistics files of the property page from the American Community Survey
// 5-year table-based summary files: one small JSON file per county.
//
//   node scripts/addresses/enrich-acs.ts [--year 2024] [--work DIR] [--out DIR] [--upload] [--dry-run]
//
// Output layout: {out}/acs/v={year}/state={ST}/county={FIPS5}.json, and `acs` set in {out}/current.json
// (docs/listings/ADDRESS_FILES.md). With --upload the files go to the bucket named by the R2_*
// variables. Nothing is estimated: a missing figure is stored as null.

import { createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createS3Client, s3ConfigFromEnv } from '../../lib/listings/addresses/s3.ts'

export const FIELDS = [
  'pop',
  'median_age',
  'median_household_income',
  'median_gross_rent',
  'median_home_value',
  'owner_occupied',
  'renter_occupied',
  'median_year_built',
] as const
export type Field = (typeof FIELDS)[number]

/** Which table and column each field is read from. */
export const SOURCES: Record<Field, { table: string; column: string }> = {
  pop: { table: 'b01003', column: 'B01003_E001' },
  median_age: { table: 'b01002', column: 'B01002_E001' },
  median_household_income: { table: 'b19013', column: 'B19013_E001' },
  median_gross_rent: { table: 'b25064', column: 'B25064_E001' },
  median_home_value: { table: 'b25077', column: 'B25077_E001' },
  owner_occupied: { table: 'b25003', column: 'B25003_E002' },
  renter_occupied: { table: 'b25003', column: 'B25003_E003' },
  median_year_built: { table: 'b25035', column: 'B25035_E001' },
}
export const TABLES = [...new Set(Object.values(SOURCES).map((s) => s.table))]

/** First two digits of a GEOID to the postal code: the 50 states, DC and Puerto Rico. */
export const STATE_BY_FIPS: Record<string, string> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE',
  '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA',
  '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN',
  '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM',
  '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI',
  '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA',
  '54': 'WV', '55': 'WI', '56': 'WY', '72': 'PR',
}

export type TractRecord = Record<Field, number | null>

const TRACT_PREFIX = '1400000US'

/** Number or null: a negative number (the Census "no estimate" codes), an empty field or text is null. */
export function parseValue(text: string | undefined): number | null {
  if (text === undefined) return null
  const trimmed = text.trim()
  if (trimmed === '') return null
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** One column of one table, tract rows only: GEOID (11 digits) -> value. Columns are found by header name. */
export function parseTable(text: string, column: string): Map<string, number | null> {
  const values = new Map<string, number | null>()
  const lines = text.split('\n')
  const header = (lines[0] ?? '').replace(/\r$/, '').split('|').map((name) => name.trim().replace(/^"|"$/g, ''))
  const at = header.indexOf(column)
  if (header[0] !== 'GEO_ID' || at === -1) throw new Error(`The table has no GEO_ID or ${column} column.`)
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line.startsWith(TRACT_PREFIX)) continue
    const fields = line.replace(/\r$/, '').split('|')
    const geoid = fields[0].slice(TRACT_PREFIX.length)
    if (!/^\d{11}$/.test(geoid)) continue
    values.set(geoid, parseValue(fields[at]))
  }
  return values
}

/** The eight fields per tract, from the text of each table (keyed by table name). */
export function buildRecords(tables: Record<string, string>): Map<string, TractRecord> {
  const records = new Map<string, TractRecord>()
  const columns = new Map<string, Map<string, number | null>>()
  for (const field of FIELDS) {
    const { table, column } = SOURCES[field]
    const key = `${table}:${column}`
    let parsed = columns.get(key)
    if (!parsed) {
      if (tables[table] === undefined) throw new Error(`Table ${table} is missing.`)
      parsed = parseTable(tables[table], column)
      columns.set(key, parsed)
    }
    for (const [geoid, value] of parsed) {
      let record = records.get(geoid)
      if (!record) {
        record = Object.fromEntries(FIELDS.map((f) => [f, null])) as TractRecord
        records.set(geoid, record)
      }
      record[field] = value
    }
  }
  return records
}

export interface CountyFile {
  state: string
  county: string
  path: string
  body: string
  tracts: number
}

/** Groups tracts into county files (compact JSON, sorted keys, newline). Tracts of unknown state codes are counted as skipped. */
export function groupByCounty(
  records: Map<string, TractRecord>,
  year: number,
  builtAt: string,
): { files: CountyFile[]; skipped: number } {
  const byCounty = new Map<string, [string, TractRecord][]>()
  let skipped = 0
  for (const [geoid, record] of records) {
    if (!STATE_BY_FIPS[geoid.slice(0, 2)]) {
      skipped++
      continue
    }
    const county = geoid.slice(0, 5)
    const list = byCounty.get(county) ?? []
    list.push([geoid.slice(5), record])
    byCounty.set(county, list)
  }
  const files: CountyFile[] = []
  for (const county of [...byCounty.keys()].sort()) {
    const state = STATE_BY_FIPS[county.slice(0, 2)]
    const tracts = byCounty.get(county) as [string, TractRecord][]
    tracts.sort((a, b) => (a[0] < b[0] ? -1 : 1))
    const lines = tracts.map(([code, record]) => `${JSON.stringify(code)}:${JSON.stringify(FIELDS.map((f) => record[f]))}`)
    const body =
      `{"built_at":${JSON.stringify(builtAt)},"county":${JSON.stringify(county)},"fields":${JSON.stringify(FIELDS)},` +
      `"period":"${year - 4}-${year}","tracts":{${lines.join(',')}},"v":1,"year":${year}}\n`
    files.push({ state, county, path: `acs/v=${year}/state=${state}/county=${county}.json`, body, tracts: tracts.length })
  }
  return { files, skipped }
}

/** `current.json` with `acs` set and the other fields kept. */
export function withAcsPointer(existing: string | null, year: number): string {
  let pointer: Record<string, unknown> = { acs: null, addresses: null, buildings: null, places: null }
  if (existing !== null) {
    const parsed: unknown = JSON.parse(existing)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) pointer = parsed as Record<string, unknown>
  }
  pointer.acs = String(year)
  const sorted = Object.fromEntries(Object.keys(pointer).sort().map((k) => [k, pointer[k]]))
  return `${JSON.stringify(sorted)}\n`
}

const url = (year: number, table: string) =>
  `https://www2.census.gov/programs-surveys/acs/summary_file/${year}/table-based-SF/data/5YRData/acsdt5y${year}-${table}.dat`

async function exists(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isFile(), () => false)
}

async function download(year: number, table: string, target: string): Promise<boolean> {
  if (await exists(target)) return false
  const response = await fetch(url(year, table))
  if (response.status !== 200 || !response.body) throw new Error(`Download of ${table} failed: HTTP ${response.status}`)
  const temp = `${target}.part`
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(temp))
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  return true
}

async function listFiles(directory: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) out.push(...(await listFiles(path)))
    else if (entry.isFile()) out.push(path)
  }
  return out.sort()
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url))
  const webRoot = resolve(here, '../..')
  const { values } = parseArgs({
    options: {
      year: { type: 'string', default: '2024' },
      work: { type: 'string', default: join(webRoot, '.data/addresses/work') },
      out: { type: 'string', default: join(webRoot, '.data/addresses/bucket') },
      upload: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
  })
  const year = Number(values.year)
  if (!Number.isInteger(year) || year < 2009 || year > 2100) throw new Error('--year must be a year such as 2024.')
  const work = resolve(values.work as string)
  const out = resolve(values.out as string)
  const dryRun = values['dry-run'] as boolean
  const started = Date.now()

  const s3Config = values.upload ? s3ConfigFromEnv() : null
  if (values.upload && !s3Config) {
    throw new Error('--upload needs the object store: set R2_ENDPOINT (or R2_ACCOUNT_ID) and the R2_* variables.')
  }

  const dir = join(work, 'acs', String(year))
  await mkdir(dir, { recursive: true })
  const tables: Record<string, string> = {}
  for (const table of TABLES) {
    const target = join(dir, `${table}.dat`)
    const fetched = await download(year, table, target)
    console.log(`${table}: ${fetched ? 'downloaded' : 'already there'}`)
    tables[table] = await readFile(target, 'utf8')
  }

  const records = buildRecords(tables)
  const builtAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const { files, skipped } = groupByCounty(records, year, builtAt)
  const bytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.body), 0)
  const nulls = Object.fromEntries(FIELDS.map((f) => [f, 0]))
  for (const record of records.values()) for (const f of FIELDS) if (record[f] === null) nulls[f]++

  const verb = dryRun ? 'would be written' : 'written'
  if (!dryRun) {
    for (const file of files) {
      const path = join(out, file.path)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file.body)
    }
    const pointerPath = join(out, 'current.json')
    const existing = await readFile(pointerPath, 'utf8').catch(() => null)
    await writeFile(pointerPath, withAcsPointer(existing, year))
  }

  let uploaded = 0
  let alreadyThere = 0
  if (s3Config) {
    if (dryRun) {
      console.log(`Dry run: would upload files under acs/v=${year}/ and set acs in current.json of the bucket.`)
    } else {
      const s3 = createS3Client(s3Config)
      const prefix = `acs/v=${year}/`
      const present = new Map((await s3.list(prefix)).objects.map((o) => [o.key, o.size]))
      for (const path of await listFiles(join(out, 'acs', `v=${year}`))) {
        const key = `${prefix}${path.slice(join(out, prefix).length + 1).split(/[\\/]/).join('/')}`
        const body = await readFile(path)
        if (present.get(key) === body.length) {
          alreadyThere++
          continue
        }
        await s3.put(key, body, { contentType: 'application/json' })
        uploaded++
      }
      const remote = await s3.get('current.json')
      await s3.put('current.json', withAcsPointer(remote ? new TextDecoder().decode(remote.bytes) : null, year), {
        contentType: 'application/json',
      })
    }
  }

  console.log(`tracts read: ${records.size}`)
  console.log(`tracts written: ${records.size - skipped}${dryRun ? ' (dry run: nothing written)' : ''}`)
  console.log(`tracts skipped (state code not in the table): ${skipped}`)
  console.log(`counties: ${files.length}`)
  console.log(`files ${verb}: ${files.length}`)
  console.log(`total bytes: ${bytes}`)
  console.log(`nulls per field: ${JSON.stringify(nulls)}`)
  if (values.upload && !dryRun) console.log(`upload: ${uploaded} sent, ${alreadyThere} already there (same size)`)
  console.log(`seconds: ${((Date.now() - started) / 1000).toFixed(1)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
