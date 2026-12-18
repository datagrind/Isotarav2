// A tiny address bucket for the reader's unit tests: three county files of a few thousand rows in
// the format of ADDRESS_FILES.md section 5.6 (written with DuckDB, row groups of 2,048 rows), a
// manifest, a ZIP file and current.json. Not a test file itself.

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { addressKey } from '../../lib/listings/addresses/key.ts'
import { slugify } from '../../lib/listings/slug.ts'

export const RELEASE = '2030-01-01.0'
export const KING = '53033'
export const SNOHOMISH = '53061'
export const PIERCE = '53053'

export interface FixtureRow {
  k: string
  number: string
  street: string
  zip: string
  lat_e6: number
  lon_e6: number
  units: number
  tract6: string
  src: string
}

export interface Fixture {
  root: string
  release: string
  rows: Map<string, FixtureRow[]>
  manifest: unknown
}

function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STREETS = [
  'Sunrise Blvd', 'Sunrise Way', 'Sunset Ave', 'Main Street', 'Maple Court', 'North Creek Parkway', 'Alder Drive',
  'Bear Creek Road', 'Cedar Lane', 'Division Street', 'Evergreen Way', 'First Avenue', 'Garden Place', 'Hill Terrace',
  'Island Crest Way', 'Juniper Circle', 'Kenmore Road', 'Lakeview Boulevard', 'Mill Road', 'Orchard Street',
]

/** 'Bothell' in King (4,000 addresses) and Snohomish (1,500); 'Mill Creek' in King (3,000) and Snohomish (60). */
const PLAN: { city: string; name: string; fips: string; count: number; zip: string }[] = [
  { city: 'bothell', name: 'Bothell', fips: KING, count: 4000, zip: '98011' },
  { city: 'bothell', name: 'Bothell', fips: SNOHOMISH, count: 1500, zip: '98012' },
  { city: 'mill-creek', name: 'Mill Creek', fips: KING, count: 3000, zip: '98012' },
  { city: 'mill-creek', name: 'Mill Creek', fips: SNOHOMISH, count: 60, zip: '98012' },
  { city: 'tacoma', name: 'Tacoma', fips: PIERCE, count: 3000, zip: '98402' },
]

function makeRows(seed: number, city: string, count: number, zip: string, taken: Set<string>): FixtureRow[] {
  const random = prng(seed)
  const rows = new Map<string, FixtureRow>()
  let n = 0
  while (rows.size < count) {
    const street = STREETS[Math.floor(random() * STREETS.length)]
    const number = String(100 + Math.floor(random() * 9800))
    const k = `${city}/${addressKey(slugify(`${number} ${street}`))}`
    if (rows.has(k) || taken.has(k)) continue
    n++
    rows.set(k, {
      k,
      number,
      street,
      // every 25th row has no ZIP: the ZIP search keeps those
      zip: n % 25 === 0 ? '' : zip,
      lat_e6: 47_000_000 + Math.floor(random() * 700_000),
      lon_e6: -122_500_000 + Math.floor(random() * 600_000),
      units: n % 7 === 0 ? 1 + Math.floor(random() * 40) : 0,
      tract6: n % 11 === 0 ? '' : String(100000 + Math.floor(random() * 899999)),
      src: n % 2 === 0 ? 'National Address Database' : `us/wa/${city}`,
    })
  }
  for (const k of rows.keys()) taken.add(k)
  return [...rows.values()]
}

function put(rows: Map<string, FixtureRow[]>, fips: string, extra: FixtureRow[]): void {
  rows.set(fips, [...(rows.get(fips) ?? []), ...extra])
}

/** A known row by hand, so tests can name it. */
function known(city: string, number: string, street: string, over: Partial<FixtureRow> = {}): FixtureRow {
  return {
    k: `${city}/${addressKey(slugify(`${number} ${street}`))}`,
    number,
    street,
    zip: '98011',
    lat_e6: 47_760_123,
    lon_e6: -122_205_456,
    units: 0,
    tract6: '050200',
    src: 'National Address Database',
    ...over,
  }
}

export async function buildFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'address-reader-'))
  const rows = new Map<string, FixtureRow[]>()
  let seed = 1
  // A key is in one county file only (it is unique within the state).
  const taken = new Set<string>()
  for (const part of PLAN) put(rows, part.fips, makeRows(seed++, part.city, part.count, part.zip, taken))

  // Rows the tests name. They replace a random row with the same key if there is one.
  put(rows, KING, [
    known('bothell', '7501', 'Sunrise Blvd', { units: 48, zip: '98011' }),
    known('bothell', '7501', 'Sunrise Way'),
    known('bothell', '7501', 'Sunset Ave', { zip: '' }),
    known('bothell', '7502', 'Sunrise Blvd', { zip: '98199' }),
    known('bothell', '7510', 'North Main Street'),
    known('bothell', '12-14', 'Hill Terrace', { tract6: '' }),
    known('bothell', '7501A', 'Cedar Lane'),
    known('mill-creek', '9000', 'Mill Road'),
    // Twenty addresses with one number (limits), and two cities of ZIP 98012 with number 8001.
    ...STREETS.map((street) => known('bothell', '8000', street)),
    ...STREETS.slice(0, 3).map((street) => known('mill-creek', '8001', street, { zip: '98012' })),
  ])
  put(rows, SNOHOMISH, [
    known('mill-creek', '4242', 'Alder Drive', { zip: '98012', src: 'us/wa/snohomish' }),
    ...STREETS.slice(0, 2).map((street) => known('bothell', '8001', street, { zip: '98012' })),
  ])

  // The Snohomish row must not also exist in King (a random row could have the same key).
  rows.set(KING, rows.get(KING)!.filter((row) => row.k !== 'mill-creek/4242-alder-dr'))

  const counties = new Map<string, FixtureRow[]>()
  for (const [fips, list] of rows) {
    const byKey = new Map<string, FixtureRow>()
    for (const row of list) byKey.set(row.k, row)
    counties.set(fips, [...byKey.values()].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)))
  }

  const base = join(root, 'addresses', `v=${RELEASE}`)
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  for (const [fips, list] of counties) {
    const dir = join(base, 'state=WA', `county=${fips}`)
    await mkdir(dir, { recursive: true })
    const json = join(root, `rows-${fips}.json`)
    await writeFile(json, JSON.stringify(list))
    const target = join(dir, 'part-0.parquet').replace(/'/g, "''")
    await connection.run(`
      COPY (
        SELECT k, number, street, zip, lat_e6::INTEGER AS lat_e6, lon_e6::INTEGER AS lon_e6, units::SMALLINT AS units, tract6, src
        FROM read_json('${json.replace(/'/g, "''")}', columns = {k: 'VARCHAR', number: 'VARCHAR', street: 'VARCHAR', zip: 'VARCHAR',
          lat_e6: 'BIGINT', lon_e6: 'BIGINT', units: 'BIGINT', tract6: 'VARCHAR', src: 'VARCHAR'})
        ORDER BY k
      ) TO '${target}' (FORMAT PARQUET, PARQUET_VERSION V1, COMPRESSION ZSTD, ROW_GROUP_SIZE 2048)`)
  }
  connection.closeSync()
  instance.closeSync()

  const cityCounts = new Map<string, [string, [string, number][]]>()
  for (const part of PLAN) {
    const entry = cityCounts.get(part.city) ?? [part.name, []]
    entry[1].push([part.fips, counties.get(part.fips)!.filter((row) => row.k.startsWith(`${part.city}/`)).length])
    cityCounts.set(part.city, entry)
  }
  for (const entry of cityCounts.values()) entry[1].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const manifest = {
    addresses: [...counties.values()].reduce((sum, list) => sum + list.length, 0),
    cities: Object.fromEntries([...cityCounts].sort()),
    counties: { [KING]: 'King County', [PIERCE]: 'Pierce County', [SNOHOMISH]: 'Snohomish County', '53077': 'Yakima County' },
    release: RELEASE,
    state: 'WA',
    v: 1,
    zips: {
      '98011': [['bothell'], KING],
      '98012': [['bothell', 'mill-creek'], KING],
      // The reference knows 98021 as Bothell only; the files also use Mill Creek for it.
      '98021': [['mill-creek', 'bothell'], KING],
      '98402': [['tacoma'], PIERCE],
    },
  }
  await writeJson(join(base, 'state=WA', 'manifest.json'), manifest)
  await writeJson(join(base, 'state=OR', 'manifest.json'), {
    addresses: 0, cities: {}, counties: { '41051': 'Multnomah County' }, release: RELEASE, state: 'OR', v: 1, zips: {},
  })
  await writeJson(join(base, 'zips', 'zip3=980.json'), {
    '98011': ['WA', KING, 'King County', [['bothell', 'Bothell']]],
    '98012': ['WA', KING, 'King County', [['bothell', 'Bothell'], ['mill-creek', 'Mill Creek']]],
    '98021': ['WA', KING, 'King County', [['bothell', 'Bothell']]],
    '98402': ['WA', PIERCE, 'Pierce County', [['tacoma', 'Tacoma']]],
  })
  await writeJson(join(base, 'zips', 'zip3=970.json'), {
    '97001': ['OR', '41051', 'Multnomah County', [['portland', 'Portland']]],
  })
  await writeJson(join(root, 'current.json'), { acs: null, addresses: RELEASE, buildings: null, places: null })
  return { root, release: RELEASE, rows: counties, manifest }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, `${JSON.stringify(value)}\n`)
}
