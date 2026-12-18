// The address build (docs/listings/ADDRESS_FILES.md sections 4, 5, 6 and 8): Overture addresses to
// one Parquet file per county, JSON lookup files and the ZIP reference. build.ts and refresh.ts
// call runBuild().

import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { parseArgs } from 'node:util'
import { DuckDBInstance } from '@duckdb/node-api'
import type { DuckDBConnection } from '@duckdb/node-api'
import { addressKeyOf } from '../../lib/listings/addresses/key.ts'
import { slugify } from '../../lib/listings/slug.ts'
import {
  DEFAULT_OUT,
  DEFAULT_WORK,
  ROW_GROUP_SIZE,
  compareReleases,
  isReleaseName,
  latestOvertureRelease,
  listAddressFiles,
  withAddressesRelease,
  writeJsonFile,
} from './common.ts'
import { buildZipReference } from './zip-reference.ts'
import type { ZipSeen } from './zip-reference.ts'

export const BUILD_USAGE = `Usage: node scripts/addresses/build.ts --states CA,NV | ALL
         [--release 2026-12-16.0 | latest] [--work DIR] [--out DIR] [--memory 4GB] [--threads 3]
         [--only extract] [--force-extract] [--set-current]`

const TRACT_URL = 'https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_tract_500k.zip'
const TRACT_ZIP = 'cb_2025_us_tract_500k.zip'
const ZCTA_URL = 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520'
const ZCTA_FILES = ['place20', 'county20', 'cousub20'].map((name) => `tab20_zcta520_${name}_natl.txt`)
const ALLOWED_FILE = new URL('./sources-allowed.json', import.meta.url)

/**
 * The licence tags a record may carry without anyone's approval (ADDRESS_FILES.md 5.1). A record
 * with any other tag, with no tag, or with more than one source is left out unless its dataset is
 * listed in sources-allowed.json. Release 2026-12-16.0 uses these six tags and
 * LicenseRef-Proprietary, and every record has exactly one source. A tag that a later release adds
 * stays out until it is added here.
 */
export const OPEN_LICENSES: readonly string[] = [
  'LicenseRef-Public-Domain-US',
  'LicenseRef-Public-Domain-US-CA-Law',
  'LicenseRef-Public-Domain-US-FL-Law',
  'CC-BY-4.0',
  'CC0-1.0',
  'PDDL-1.0',
]
const SEVERAL_SOURCES = 'more than one source'
const NO_LICENSE = 'no licence'

/**
 * SQL over the columns src_dataset, src_license and nsrc: true for a record that is left out for its
 * licence. It is never NULL, so `NOT (...)` keeps exactly the other records.
 */
export function leftOutSql(allowed: readonly string[]): string {
  const open = `(${OPEN_LICENSES.map(lit).join(', ')})`
  const notApproved = allowed.length > 0 ? `coalesce(src_dataset, '') NOT IN (${allowed.map(lit).join(', ')})` : 'TRUE'
  return `((src_license IS NULL OR src_license NOT IN ${open} OR nsrc IS NULL OR nsrc <> 1) AND ${notApproved})`
}

/** SQL: the reason a left-out record is counted under in index.json (its licence tag, when it has one). */
export const LEFT_OUT_REASON_SQL = `CASE WHEN nsrc IS NULL OR nsrc <> 1 THEN ${lit(SEVERAL_SOURCES)} ELSE coalesce(src_license, ${lit(NO_LICENSE)}) END`

export interface BuildOptions {
  /** 'ALL' or a list of postal codes. */
  states: 'ALL' | string[]
  /** A release name, or 'latest'. */
  release: string
  work: string
  out: string
  memory: string
  threads: number
  onlyExtract: boolean
  forceExtract: boolean
  setCurrent: boolean
  /** Never write current.json (the refresh sets the pointer itself, after the upload). */
  noCurrent?: boolean
}

export const DEFAULT_BUILD_OPTIONS: Omit<BuildOptions, 'states'> = {
  release: 'latest',
  work: DEFAULT_WORK,
  out: DEFAULT_OUT,
  memory: '4GB',
  threads: 3,
  onlyExtract: false,
  forceExtract: false,
  setCurrent: false,
}

/** `ALL`, or a comma list of two-letter codes (upper-cased, duplicates removed). Throws on anything else. */
export function parseStates(text: string): 'ALL' | string[] {
  if (text.trim().toUpperCase() === 'ALL') return 'ALL'
  const list = text.split(',').map((part) => part.trim().toUpperCase())
  if (list.some((code) => !/^[A-Z]{2}$/.test(code))) {
    throw new Error(`--states must be ALL or a comma list of two-letter codes, got "${text}".`)
  }
  return [...new Set(list)]
}

export function parseBuildArgs(argv: string[]): BuildOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      states: { type: 'string' },
      release: { type: 'string', default: 'latest' },
      work: { type: 'string' },
      out: { type: 'string' },
      memory: { type: 'string', default: '4GB' },
      threads: { type: 'string', default: '3' },
      only: { type: 'string' },
      'force-extract': { type: 'boolean', default: false },
      'set-current': { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  })
  if (!values.states) throw new Error('--states is required (ALL or a list such as CA,NV).')
  if (values.release !== 'latest' && !isReleaseName(values.release as string)) {
    throw new Error(`--release must be "latest" or a release name such as 2026-12-16.0, got "${values.release}".`)
  }
  if (values.only !== undefined && values.only !== 'extract') throw new Error(`--only accepts "extract", got "${values.only}".`)
  if (!/^\d+(\.\d+)?\s?(KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/i.test(values.memory as string)) {
    throw new Error(`--memory must look like 4GB, got "${values.memory}".`)
  }
  const threads = Number(values.threads)
  if (!Number.isInteger(threads) || threads < 1) throw new Error(`--threads must be a positive integer, got "${values.threads}".`)
  return {
    states: parseStates(values.states),
    release: values.release as string,
    work: values.work ?? DEFAULT_WORK,
    out: values.out ?? DEFAULT_OUT,
    memory: values.memory as string,
    threads,
    onlyExtract: values.only === 'extract',
    forceExtract: values['force-extract'] as boolean,
    setCurrent: values['set-current'] as boolean,
  }
}

// --- DuckDB helpers -------------------------------------------------------------------------

function lit(text: string): string {
  return `'${text.replaceAll("'", "''")}'`
}

class Db {
  conn: DuckDBConnection
  constructor(conn: DuckDBConnection) {
    this.conn = conn
  }
  async exec(sql: string): Promise<void> {
    await this.conn.run(sql)
  }
  async rows(sql: string): Promise<unknown[][]> {
    return (await this.conn.runAndReadAll(sql)).getRowsJS() as unknown[][]
  }
  async one(sql: string): Promise<unknown[]> {
    return (await this.rows(sql))[0]
  }
  /** Rows in chunks, for result sets too large to hold as one array of arrays. */
  async *chunks(sql: string): AsyncGenerator<unknown[][]> {
    const result = await this.conn.stream(sql)
    for await (const rows of result.yieldRowsJs()) yield rows as unknown[][]
  }
}

async function openDb(work: string, memory: string, threads: number): Promise<Db> {
  const temp = `${work}/tmp`
  mkdirSync(temp, { recursive: true })
  const instance = await DuckDBInstance.create(':memory:')
  const db = new Db(await instance.connect())
  try {
    await db.exec('LOAD spatial; LOAD httpfs')
  } catch {
    await db.exec('INSTALL spatial; INSTALL httpfs; LOAD spatial; LOAD httpfs')
  }
  await db.exec(`SET memory_limit=${lit(memory)}; SET threads=${threads}; SET temp_directory=${lit(temp)}`)
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy
  if (proxy) {
    const url = new URL(proxy)
    await db.exec(`SET http_proxy=${lit(url.host)}`)
    if (url.username) await db.exec(`SET http_proxy_username=${lit(decodeURIComponent(url.username))}; SET http_proxy_password=${lit(decodeURIComponent(url.password))}`)
  }
  const ca = process.env.SSL_CERT_FILE ?? process.env.NODE_EXTRA_CA_CERTS
  if (ca && existsSync(ca)) await db.exec(`SET ca_cert_file=${lit(ca)}`)
  return db
}

// --- Inputs ---------------------------------------------------------------------------------

async function download(url: string, path: string): Promise<void> {
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  const response = await fetch(url, { signal: AbortSignal.timeout(30 * 60_000) })
  if (!response.ok || !response.body) throw new Error(`Download of ${url} failed: HTTP ${response.status}`)
  const partial = `${path}.part`
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(partial))
  renameSync(partial, path)
}

async function ensureCensus(work: string, log: (line: string) => void): Promise<void> {
  const dir = `${work}/census`
  if (!existsSync(`${dir}/${TRACT_ZIP}`)) {
    log(`downloading ${TRACT_ZIP}`)
    await download(TRACT_URL, `${dir}/${TRACT_ZIP}`)
  }
  for (const name of ZCTA_FILES) {
    if (!existsSync(`${dir}/${name}`)) {
      log(`downloading ${name}`)
      await download(`${ZCTA_URL}/${name}`, `${dir}/${name}`)
    }
  }
}

interface ExtractMarker {
  release: string
  rows: number
  states: 'ALL' | string[]
}

function readMarker(path: string): ExtractMarker | null {
  try {
    const marker = JSON.parse(readFileSync(path, 'utf8')) as { release: string; rows: number; states: unknown }
    const states = marker.states === 'ALL' ? 'ALL' : Array.isArray(marker.states) ? (marker.states as string[]) : String(marker.states).split(',')
    return { release: marker.release, rows: marker.rows, states }
  } catch {
    return null
  }
}

/** True when the marker's extract has every state that `wanted` needs. */
export function markerCovers(marker: ExtractMarker | null, release: string, wanted: 'ALL' | string[]): boolean {
  if (!marker || marker.release !== release) return false
  if (marker.states === 'ALL') return true
  return wanted !== 'ALL' && wanted.every((state) => (marker.states as string[]).includes(state))
}

async function ensureExtract(db: Db, options: BuildOptions, release: string, log: (line: string) => void): Promise<void> {
  const dir = `${options.work}/raw/v=${release}`
  const markerPath = `${dir}/_SUCCESS`
  if (!options.forceExtract && markerCovers(readMarker(markerPath), release, options.states)) {
    log(`extract of ${release} found in ${dir}`)
    return
  }
  const started = Date.now()
  log(`listing the address files of ${release}`)
  const urls = await listAddressFiles(release)
  if (urls.length === 0) throw new Error(`Overture has no address files for release ${release}.`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const stateFilter =
    options.states === 'ALL' ? '' : ` AND address_levels[1].value IN (${options.states.map(lit).join(', ')})`
  log(`extracting US rows of ${urls.length} files (${options.states === 'ALL' ? 'all states' : options.states.join(',')})`)
  await db.exec('SET preserve_insertion_order=false')
  await db.exec(`
    COPY (
      SELECT id, number, street, unit, postcode, postal_city,
             address_levels[1].value AS state, address_levels[2].value AS lvl2, address_levels[3].value AS lvl3,
             len(address_levels) AS nlev,
             ST_X(geometry) AS lon, ST_Y(geometry) AS lat,
             sources[1].dataset AS src_dataset, sources[1].license AS src_license,
             sources[1].provider AS src_provider, sources[1].resource AS src_resource,
             sources[1].version AS src_version, len(sources) AS nsrc
      FROM read_parquet([${urls.map(lit).join(',')}])
      WHERE country = 'US'${stateFilter}
    ) TO ${lit(dir)} (FORMAT parquet, PARTITION_BY (state), COMPRESSION zstd, ROW_GROUP_SIZE 500000)`)
  await db.exec('RESET preserve_insertion_order')
  const rows = Number((await db.one(`SELECT count(*) FROM read_parquet(${lit(`${dir}/*/*.parquet`)}, hive_partitioning=true)`))[0])
  writeFileSync(markerPath, `${JSON.stringify({ release, rows, states: options.states })}\n`)
  log(`extract done: ${rows} rows in ${((Date.now() - started) / 1000).toFixed(0)}s`)
}

// --- One state ------------------------------------------------------------------------------

export interface StateReport {
  records: number
  excluded_license: number
  no_number_or_street: number
  no_county: number
  no_key: number
  addresses: number
  with_units: number
  multi_county_groups: number
  cities: number
  zips: number
  files: number
  bytes: number
}

const MACROS = [
  `CREATE OR REPLACE MACRO capword(w) AS array_to_string(list_transform(string_split(w, '-'), lambda p: upper(p[1]) || p[2:]), '-')`,
  `CREATE OR REPLACE MACRO titlecase(s) AS CASE WHEN s = upper(s) AND regexp_matches(s, '[A-Z]{2}')
  THEN array_to_string(list_transform(string_split(lower(s), ' '),
         lambda w: CASE WHEN w IN ('n','s','e','w','ne','nw','se','sw','us','sr','cr','fm') THEN upper(w) ELSE capword(w) END), ' ')
  ELSE s END`,
  `CREATE OR REPLACE MACRO clean(x) AS regexp_replace(trim(x), '\\s+', ' ', 'g')`,
  `CREATE OR REPLACE MACRO okcity(x) AS (x IS NOT NULL AND clean(x) <> '' AND NOT regexp_matches(x, '[0-9]'))`,
]

const TEMP_TABLES = ['raw_st', 'rec', 'st_tracts', 'loc', 'zipcounty', 'slugs', 'keys', 'zipcity', 'res', 'keyed', 'cityname', 'merged']

interface Totals {
  excluded: Map<string, [string, number]>
  sources: Map<string, [string, number]>
  seen: Map<string, ZipSeen[]>
}

/** A two-column table (text, v) from computed pairs, loaded through a newline-delimited JSON file. */
async function loadPairs(db: Db, table: string, work: string, texts: AsyncIterable<string[]>, compute: (text: string) => string): Promise<void> {
  const path = `${work}/tmp/${table}.ndjson`
  const out = createWriteStream(path, { encoding: 'utf8' })
  let count = 0
  for await (const batch of texts) {
    let block = ''
    for (const text of batch) {
      block += `${JSON.stringify({ text, v: compute(text) })}\n`
      count += 1
    }
    if (!out.write(block)) await new Promise<void>((done) => out.once('drain', () => done()))
  }
  await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())))
  await db.exec(`CREATE OR REPLACE TEMP TABLE ${table} (text VARCHAR, v VARCHAR)`)
  if (count > 0) {
    await db.exec(
      `INSERT INTO ${table} SELECT text, v FROM read_json(${lit(path)}, format='newline_delimited', columns={text:'VARCHAR', v:'VARCHAR'})`,
    )
  }
  rmSync(path, { force: true })
}

async function* textBatches(db: Db, sql: string): AsyncGenerator<string[]> {
  for await (const rows of db.chunks(sql)) yield rows.map((row) => row[0] as string)
}

async function buildState(
  db: Db,
  options: BuildOptions,
  release: string,
  allowed: string[],
  st: string,
  totals: Totals,
): Promise<StateReport> {
  const raw = `${options.work}/raw/v=${release}`
  const stateDir = `${raw}/state=${st}`
  const columns = 'id, number, street, unit, postcode, postal_city, lvl2, lon, lat, src_dataset, src_license, nsrc'
  const source = existsSync(stateDir)
    ? `(SELECT ${columns} FROM read_parquet(${lit(`${stateDir}/*.parquet`)}))`
    : `(SELECT NULL::VARCHAR id, NULL::VARCHAR number, NULL::VARCHAR street, NULL::VARCHAR unit, NULL::VARCHAR postcode, NULL::VARCHAR postal_city, NULL::VARCHAR lvl2, 0::DOUBLE lon, 0::DOUBLE lat, NULL::VARCHAR src_dataset, NULL::VARCHAR src_license, 1::BIGINT nsrc WHERE false)`
  const count = async (sql: string) => Number((await db.one(sql))[0])
  const leftOut = leftOutSql(allowed)

  // 0. read, leave out, drop
  await db.exec(`CREATE OR REPLACE TEMP TABLE raw_st AS SELECT ${columns} FROM ${source}`)
  const records = await count('SELECT count(*) FROM raw_st')
  const excl = await db.rows(
    `SELECT coalesce(src_dataset, '(no dataset)'), ${LEFT_OUT_REASON_SQL}, count(*) FROM raw_st WHERE ${leftOut} GROUP BY 1, 2 ORDER BY 1, 2`,
  )
  let excludedLicense = 0
  for (const [dataset, reason, n] of excl) {
    const name = String(dataset)
    const before = totals.excluded.get(name)
    totals.excluded.set(name, [before?.[0] ?? String(reason), (before?.[1] ?? 0) + Number(n)])
    excludedLicense += Number(n)
  }
  await db.exec(`
    CREATE OR REPLACE TEMP TABLE rec AS
    SELECT id, clean(number) AS number, clean(street) AS street, nullif(clean(unit), '') AS unit,
           coalesce(nullif(regexp_extract(postcode, '^([0-9]{5})(-[0-9]*)?$', 1), ''), '') AS zip,
           CASE WHEN okcity(postal_city) THEN titlecase(clean(postal_city)) WHEN okcity(lvl2) THEN titlecase(clean(lvl2)) END AS city_raw,
           lon, lat, src_dataset AS src, src_license AS lic
    FROM raw_st
    WHERE NOT ${leftOut}
      AND number IS NOT NULL AND street IS NOT NULL AND clean(number) <> '' AND clean(street) <> ''`)
  await db.exec('DROP TABLE raw_st')
  const nRec = await count('SELECT count(*) FROM rec')
  const noNumberOrStreet = records - excludedLicense - nRec

  // 1. locate: the tract of the state that contains the point (smallest GEOID when two touch it)
  await db.exec(`CREATE OR REPLACE TEMP TABLE st_tracts AS SELECT GEOID, geom FROM tracts WHERE STUSPS = ${lit(st)}`)
  await db.exec(`CREATE OR REPLACE TEMP TABLE loc AS
    SELECT r.id, min(t.GEOID) AS tract FROM rec r JOIN st_tracts t ON ST_Contains(t.geom, ST_Point(r.lon, r.lat)) GROUP BY r.id`)
  await db.exec('DROP TABLE st_tracts')

  // 2. county of a ZIP: the county most of its located records are in
  await db.exec(`CREATE OR REPLACE TEMP TABLE zipcounty AS
    SELECT zip, county FROM (
      SELECT r.zip, substr(l.tract,1,5) AS county,
             row_number() OVER (PARTITION BY r.zip ORDER BY count(*) DESC, substr(l.tract,1,5)) AS rn
      FROM rec r JOIN loc l USING (id) WHERE r.zip <> '' GROUP BY 1, 2) WHERE rn = 1`)

  // 3. slug and key dictionaries, computed with the site's own functions
  await loadPairs(
    db,
    'slugs',
    options.work,
    textBatches(db, `SELECT DISTINCT city_raw FROM rec WHERE city_raw IS NOT NULL UNION SELECT name FROM counties WHERE st = ${lit(st)}`),
    slugify,
  )
  await loadPairs(db, 'keys', options.work, textBatches(db, 'SELECT DISTINCT number FROM rec UNION SELECT DISTINCT street FROM rec'), addressKeyOf)

  // 4. county, city slug, key
  await db.exec(`CREATE OR REPLACE TEMP TABLE zipcity AS
    SELECT zip, city_slug FROM (
      SELECT r.zip, s.v AS city_slug, row_number() OVER (PARTITION BY r.zip ORDER BY count(*) DESC, s.v) AS rn
      FROM rec r JOIN slugs s ON s.text = r.city_raw WHERE r.zip <> '' AND s.v <> '' GROUP BY 1, 2) WHERE rn = 1`)
  await db.exec(`CREATE OR REPLACE TEMP TABLE res AS
    SELECT r.id, r.number, r.street, r.unit, r.zip, r.lon, r.lat, r.src, r.lic,
           coalesce(substr(l.tract,1,5), zc.county) AS county,
           coalesce(substr(l.tract,6,6), '') AS tract6,
           CASE WHEN cs.v <> '' THEN r.city_raw END AS own_city,
           nullif(cs.v, '') AS own_slug, zy.city_slug AS zip_slug,
           kn.v AS numkey, ks.v AS streetkey
    FROM rec r LEFT JOIN loc l USING (id)
         LEFT JOIN zipcounty zc ON l.tract IS NULL AND zc.zip = r.zip AND r.zip <> ''
         LEFT JOIN slugs cs ON cs.text = r.city_raw
         LEFT JOIN zipcity zy ON zy.zip = r.zip AND r.zip <> ''
         LEFT JOIN keys kn ON kn.text = r.number
         LEFT JOIN keys ks ON ks.text = r.street`)
  await db.exec('DROP TABLE rec; DROP TABLE loc; DROP TABLE zipcounty; DROP TABLE zipcity; DROP TABLE keys')
  const noCounty = await count('SELECT count(*) FROM res WHERE county IS NULL')
  await db.exec(`CREATE OR REPLACE TEMP TABLE keyed AS
    SELECT res.*, coalesce(own_slug, zip_slug, cn.v) AS city_slug, numkey || '-' || streetkey AS akey
    FROM res JOIN counties c ON c.county = res.county LEFT JOIN slugs cn ON cn.text = c.name
    WHERE res.county IS NOT NULL`)
  await db.exec('DROP TABLE res')
  const noKey = await count(`SELECT count(*) FROM keyed WHERE numkey = '' OR streetkey = '' OR city_slug IS NULL OR city_slug = ''`)

  // 5. display name of each city slug: its most common spelling; a county-name city keeps the county name
  await db.exec(`CREATE OR REPLACE TEMP TABLE cityname AS
    SELECT city_slug, name FROM (
      SELECT own_slug AS city_slug, own_city AS name, row_number() OVER (PARTITION BY own_slug ORDER BY count(*) DESC, own_city) AS rn
      FROM keyed WHERE own_slug IS NOT NULL GROUP BY 1, 2) WHERE rn = 1`)
  await db.exec(`INSERT INTO cityname SELECT s.v, min(c.name) FROM counties c JOIN slugs s ON s.text = c.name
                 WHERE c.st = ${lit(st)} AND s.v NOT IN (SELECT city_slug FROM cityname) GROUP BY 1`)
  await db.exec('DROP TABLE slugs')

  // 6. merge: one row per city slug and key
  await db.exec(`CREATE OR REPLACE TEMP TABLE merged AS
    SELECT city_slug, k, rep.county AS county, rep.number AS number, titlecase(rep.street) AS street,
           coalesce(nullif(rep.zip, ''), zip_any, '') AS zip,
           round(rep.lat * 1e6)::INTEGER AS lat_e6, round(rep.lon * 1e6)::INTEGER AS lon_e6,
           least(n_units, 32767)::SMALLINT AS units, rep.tract6 AS tract6, rep.src AS src, rep.lic AS lic, records, n_county
    FROM (
      SELECT city_slug, city_slug || '/' || akey AS k,
             arg_min({'number': number, 'street': street, 'zip': zip, 'lat': lat, 'lon': lon, 'county': county, 'tract6': tract6, 'src': src, 'lic': lic},
                     {'u': (unit IS NOT NULL)::INTEGER, 'id': id}) AS rep,
             min(zip) FILTER (WHERE zip <> '') AS zip_any,
             count(DISTINCT unit) AS n_units, count(*) AS records, count(DISTINCT county) AS n_county
      FROM keyed WHERE numkey <> '' AND streetkey <> '' AND city_slug IS NOT NULL AND city_slug <> ''
      GROUP BY city_slug, akey)`)
  await db.exec('DROP TABLE keyed')
  const s1 = await db.one(
    `SELECT count(*), coalesce(sum((units>0)::INT),0), coalesce(sum((n_county>1)::INT),0), count(DISTINCT city_slug), count(DISTINCT nullif(zip,'')) FROM merged`,
  )
  for (const [dataset, license, n] of await db.rows('SELECT src, lic, count(*) FROM merged GROUP BY 1, 2')) {
    const name = String(dataset)
    totals.sources.set(name, [String(license), (totals.sources.get(name)?.[1] ?? 0) + Number(n)])
  }

  // 7. files
  const sdir = `${options.out}/addresses/v=${release}/state=${st}`
  rmSync(sdir, { recursive: true, force: true })
  let bytes = 0
  let files = 0
  for (const [county] of await db.rows('SELECT county, count(*) FROM merged GROUP BY 1 ORDER BY 1')) {
    const path = `${sdir}/county=${county}/part-0.parquet`
    mkdirSync(`${sdir}/county=${county}`, { recursive: true })
    await db.exec(`COPY (SELECT k, number, street, zip, lat_e6, lon_e6, units, tract6, src FROM merged WHERE county = ${lit(String(county))} ORDER BY k)
                   TO ${lit(path)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE ${ROW_GROUP_SIZE}, PARQUET_VERSION v1)`)
    bytes += statSync(path).size
    files += 1
  }

  // 8. manifest
  const cities = new Map<string, [string, [string, number][]]>()
  for (const [slug, name, county, n] of await db.rows(`SELECT m.city_slug, cn.name, m.county, count(*) n FROM merged m JOIN cityname cn USING (city_slug)
                                                       GROUP BY 1, 2, 3 ORDER BY 1, n DESC, 3`)) {
    const entry = cities.get(slug as string) ?? [name as string, []]
    entry[1].push([county as string, Number(n)])
    cities.set(slug as string, entry)
  }
  const zipCities = new Map<string, [string, number][]>()
  for (const [zip, slug, n] of await db.rows(`SELECT zip, city_slug, count(*) n FROM merged WHERE zip <> '' GROUP BY 1, 2 ORDER BY 1, n DESC, 2`)) {
    const list = zipCities.get(zip as string) ?? []
    list.push([slug as string, Number(n)])
    zipCities.set(zip as string, list)
  }
  const zipCounty = new Map(
    (
      await db.rows(`SELECT zip, county FROM (SELECT zip, county, row_number() OVER (PARTITION BY zip ORDER BY count(*) DESC, county) rn
                                              FROM merged WHERE zip <> '' GROUP BY 1, 2) WHERE rn = 1`)
    ).map(([zip, county]) => [zip as string, county as string]),
  )
  const manifestZips = new Map<string, [string[], string]>()
  for (const [zip, list] of zipCities) {
    manifestZips.set(zip, [list.slice(0, 4).map(([slug]) => slug), zipCounty.get(zip) as string])
    const rows = list.reduce((sum, [, n]) => sum + n, 0)
    const floor = Math.max(3, Math.ceil(0.02 * rows))
    let keep = list.filter(([, n]) => n >= floor).map(([slug, n]) => ({ slug, name: (cities.get(slug) as [string, unknown])[0], n }))
    if (keep.length === 0) keep = [{ slug: list[0][0], name: (cities.get(list[0][0]) as [string, unknown])[0], n: list[0][1] }]
    const seen = totals.seen.get(zip) ?? []
    seen.push({ state: st, rows, county: zipCounty.get(zip) as string, keep: keep.slice(0, 6) })
    totals.seen.set(zip, seen)
  }
  const counties = Object.fromEntries(
    (await db.rows(`SELECT county, name FROM counties WHERE st = ${lit(st)} ORDER BY 1`)).map(([code, name]) => [code as string, name as string]),
  )
  const addresses = Number(s1[0])
  writeJsonFile(`${sdir}/manifest.json`, { v: 1, state: st, release, addresses, counties, cities, zips: manifestZips })
  for (const table of TEMP_TABLES) await db.exec(`DROP TABLE IF EXISTS ${table}`)

  return {
    records,
    excluded_license: excludedLicense,
    no_number_or_street: noNumberOrStreet,
    no_county: noCounty,
    no_key: noKey,
    addresses,
    with_units: Number(s1[1]),
    multi_county_groups: Number(s1[2]),
    cities: Number(s1[3]),
    zips: Number(s1[4]),
    files,
    bytes,
  }
}

// --- The build ------------------------------------------------------------------------------

export interface BuildResult {
  release: string
  states: string[]
  totals: Record<string, number>
  zips: number
  seconds: number
  maxRssMb: number
}

function maxRssMb(): number {
  return Math.round(process.resourceUsage().maxRSS / 1024)
}

export async function runBuild(given: BuildOptions, log: (line: string) => void = console.log): Promise<BuildResult> {
  const options = { ...given, work: resolve(given.work), out: resolve(given.out) }
  const started = Date.now()
  const stamp = () => `[${((Date.now() - started) / 1000).toFixed(1).padStart(7)}s]`
  const say = (line: string) => log(`${stamp()} ${line}`)
  const release = options.release === 'latest' ? await latestOvertureRelease() : options.release
  say(`release ${release}`)
  mkdirSync(options.work, { recursive: true })
  await ensureCensus(options.work, say)
  const db = await openDb(options.work, options.memory, options.threads)
  try {
    await ensureExtract(db, options, release, say)
    if (options.onlyExtract) {
      return { release, states: [], totals: {}, zips: 0, seconds: (Date.now() - started) / 1000, maxRssMb: maxRssMb() }
    }

    const allowed = JSON.parse(readFileSync(ALLOWED_FILE, 'utf8')) as string[]
    for (const sql of MACROS) await db.exec(sql)
    const tractZip = `/vsizip/${options.work}/census/${TRACT_ZIP}`
    await db.exec(`CREATE TABLE tracts AS SELECT GEOID, STUSPS, STATEFP, NAMELSADCO, geom FROM ST_Read(${lit(tractZip)})`)
    await db.exec(`CREATE TABLE counties AS SELECT DISTINCT substr(GEOID,1,5) AS county, NAMELSADCO AS name, STUSPS AS st, STATEFP AS statefp FROM tracts`)
    const allStates = (await db.rows('SELECT DISTINCT st FROM counties ORDER BY 1')).map((row) => row[0] as string)
    say(`tracts loaded, ${allStates.length} states and territories`)
    const states = options.states === 'ALL' ? allStates : options.states
    const unknown = states.filter((state) => !allStates.includes(state))
    if (unknown.length > 0) throw new Error(`Unknown state code(s): ${unknown.join(', ')}.`)

    // A release that is being rebuilt must not look complete: its index goes first, and comes back last.
    const releaseDir = `${options.out}/addresses/v=${release}`
    rmSync(releaseDir, { recursive: true, force: true })
    mkdirSync(releaseDir, { recursive: true })

    const totals: Totals = { excluded: new Map(), sources: new Map(), seen: new Map() }
    const report: Record<string, StateReport> = {}
    for (const st of states) {
      const t = Date.now()
      report[st] = await buildState(db, options, release, allowed, st, totals)
      say(`${st} ${JSON.stringify(report[st])} (${((Date.now() - t) / 1000).toFixed(1)}s)`)
    }

    // The ZIP reference
    const countyNames = new Map((await db.rows('SELECT county, name FROM counties')).map((row) => [row[0] as string, row[1] as string]))
    const fipsToState = new Map((await db.rows('SELECT DISTINCT statefp, st FROM counties')).map((row) => [row[0] as string, row[1] as string]))
    const reference = buildZipReference({ censusDir: `${options.work}/census`, seen: totals.seen, countyNames, fipsToState })
    const byThree = new Map<string, Map<string, unknown>>()
    for (const [zip, entry] of reference) {
      const group = byThree.get(zip.slice(0, 3)) ?? new Map()
      group.set(zip, entry)
      byThree.set(zip.slice(0, 3), group)
    }
    rmSync(`${releaseDir}/zips`, { recursive: true, force: true })
    for (const [three, group] of byThree) writeJsonFile(`${releaseDir}/zips/zip3=${three}.json`, group)

    const sum: Record<string, number> = {}
    for (const one of Object.values(report)) for (const [key, value] of Object.entries(one)) sum[key] = (sum[key] ?? 0) + value
    writeJsonFile(`${releaseDir}/index.json`, {
      v: 1,
      release,
      built_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      row_group_size: ROW_GROUP_SIZE,
      states: report,
      totals: sum,
      excluded: totals.excluded,
      sources: totals.sources,
      zips: reference.size,
    })
    const currentPath = `${options.out}/current.json`
    if (!options.noCurrent && (options.setCurrent || !existsSync(currentPath))) {
      let existing: Record<string, unknown> | null = null
      try {
        existing = JSON.parse(readFileSync(currentPath, 'utf8')) as Record<string, unknown>
      } catch {
        existing = null
      }
      writeJsonFile(currentPath, withAddressesRelease(existing, release))
    }
    const seconds = (Date.now() - started) / 1000
    say(`done: ${JSON.stringify(sum)} zips=${reference.size} zip3 files=${byThree.size} wall=${seconds.toFixed(0)}s maxrss_mb=${maxRssMb()}`)
    return { release, states, totals: sum, zips: reference.size, seconds, maxRssMb: maxRssMb() }
  } finally {
    db.conn.closeSync()
  }
}

export { compareReleases }
