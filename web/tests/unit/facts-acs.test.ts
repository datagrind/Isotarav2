import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { startStandIn } from '../../scripts/addresses/serve.ts'
import type { StandIn } from '../../scripts/addresses/serve.ts'
import { buildRecords, groupByCounty, parseTable, parseValue, withAcsPointer } from '../../scripts/addresses/enrich-acs.ts'
import {
  buildTractValue,
  formatHomeValue,
  formatIncome,
  formatRent,
  formatYearBuilt,
  loadTractStats,
  occupancyPercents,
  tractName,
} from '../../lib/listings/facts/acs.ts'
import type { AcsRecord } from '../../lib/listings/facts/acs.ts'
import { resetFactBucket } from '../../lib/listings/facts/bucket.ts'
import type { Property } from '../../lib/listings/types.ts'

const DAT = [
  'GEO_ID|NAME|B01003_E001|B01003_M001',
  '0400000US06|California|39000000|1',
  '1400000US06067008140|Census Tract 81.40|2618|10',
  '1400000US06067000100|Census Tract 1|-666666666|10',
  '1400000US06067000200|Census Tract 2||10',
  '1400000US99001000100|Census Tract x|55|10',
  '1400000US06067000300|Census Tract 3|abc|10',
  '',
].join('\n')

test('parseValue: negative, empty and text are null', () => {
  assert.equal(parseValue('-666666666'), null)
  assert.equal(parseValue(''), null)
  assert.equal(parseValue('abc'), null)
  assert.equal(parseValue('43.6'), 43.6)
  assert.equal(parseValue('0'), 0)
})

test('parseTable keeps tract rows only, by header name', () => {
  const map = parseTable(DAT, 'B01003_E001')
  assert.equal(map.size, 5)
  assert.equal(map.get('06067008140'), 2618)
  assert.equal(map.get('06067000100'), null)
  assert.equal(map.get('06067000200'), null)
  assert.equal(map.get('06067000300'), null)
  assert.equal(map.get('99001000100'), 55)
  assert.equal(map.has('06'), false)
  assert.throws(() => parseTable(DAT, 'NOPE'))
})

function tables(): Record<string, string> {
  const one = (table: string, columns: string[], value: (c: string) => string) =>
    [`GEO_ID|${columns.join('|')}`, `1400000US06067008140|${columns.map(value).join('|')}`, `1400000US06067000100|${columns.map(() => '-666666666').join('|')}`, '1400000US99001000100|' + columns.map(() => '1').join('|'), ''].join('\n')
  return {
    b01003: one('b01003', ['B01003_E001'], () => '2618'),
    b01002: one('b01002', ['B01002_E001'], () => '43.6'),
    b19013: one('b19013', ['B19013_E001'], () => '80670'),
    b25064: one('b25064', ['B25064_E001'], () => '1507'),
    b25077: one('b25077', ['B25077_E001'], () => '479300'),
    b25003: one('b25003', ['B25003_E001', 'B25003_E002', 'B25003_E003'], (c) => (c.endsWith('E002') ? '729' : c.endsWith('E003') ? '322' : '1051')),
    b25035: one('b25035', ['B25035_E001'], () => '1977'),
  }
}

test('records and county files', () => {
  const records = buildRecords(tables())
  assert.equal(records.size, 3)
  assert.deepEqual(Object.values(records.get('06067008140') as object), [2618, 43.6, 80670, 1507, 479300, 729, 322, 1977])
  const { files, skipped } = groupByCounty(records, 2024, '2026-12-18T00:00:00Z')
  assert.equal(skipped, 1)
  assert.equal(files.length, 1)
  assert.equal(files[0].path, 'acs/v=2024/state=CA/county=06067.json')
  assert.equal(
    files[0].body,
    '{"built_at":"2026-12-18T00:00:00Z","county":"06067","fields":["pop","median_age","median_household_income","median_gross_rent","median_home_value","owner_occupied","renter_occupied","median_year_built"],"period":"2020-2024","tracts":{"000100":[null,null,null,null,null,null,null,null],"008140":[2618,43.6,80670,1507,479300,729,322,1977]},"v":1,"year":2024}\n',
  )
})

test('current.json pointer keeps the other fields', () => {
  assert.equal(withAcsPointer(null, 2024), '{"acs":"2024","addresses":null,"buildings":null,"places":null}\n')
  assert.equal(
    withAcsPointer('{"acs":null,"addresses":"2026-12-16.0","buildings":null,"places":null}', 2024),
    '{"acs":"2024","addresses":"2026-12-16.0","buildings":null,"places":null}\n',
  )
})

test('display rules', () => {
  assert.equal(formatIncome(250001), '$250,000 or more')
  assert.equal(formatIncome(2499), 'Less than $2,500')
  assert.equal(formatIncome(80670), '$80,670')
  assert.equal(formatRent(3501), '$3,500 or more')
  assert.equal(formatRent(99), 'Less than $100')
  assert.equal(formatRent(1507), '$1,507')
  assert.equal(formatHomeValue(2000001), '$2,000,000 or more')
  assert.equal(formatHomeValue(9999), 'Less than $10,000')
  assert.equal(formatHomeValue(479300), '$479,300')
  assert.equal(formatYearBuilt(1938), '1939 or earlier')
  assert.equal(formatYearBuilt(2021), '2020 or later')
  assert.equal(formatYearBuilt(1977), '1977')
})

test('tract names', () => {
  assert.equal(tractName('008140'), '81.40')
  assert.equal(tractName('001200'), '12')
  assert.equal(tractName('980000'), '9800')
  assert.equal(tractName('000100'), '1')
})

test('percentages and left-out items', () => {
  assert.deepEqual(occupancyPercents(729, 322), { owned: '69%', rented: '31%' })
  assert.equal(occupancyPercents(0, 0), null)
  assert.equal(occupancyPercents(null, 5), null)
  const record: AcsRecord = {
    pop: 2618, median_age: null, median_household_income: 250001, median_gross_rent: null,
    median_home_value: null, owner_occupied: 729, renter_occupied: null, median_year_built: 2021,
  }
  const value = buildTractValue(record, '008140', '2020-2024', '2026-12-18T00:00:00Z')
  assert.deepEqual(value?.items, [
    { label: 'Population', value: '2,618' },
    { label: 'Median household income', value: '$250,000 or more' },
    { label: 'Median year built', value: '2020 or later' },
  ])
  assert.equal(value?.source, 'U.S. Census Bureau, American Community Survey 5-year estimates, 2020–2024')
  assert.equal(value?.asOf, '2026-12-18')
  const empty = Object.fromEntries(Object.keys(record).map((k) => [k, null])) as AcsRecord
  assert.equal(buildTractValue(empty, '008140', '2020-2024', '2026-12-18T00:00:00Z'), null)
})

let root = ''
let standIn: StandIn
const saved: Record<string, string | undefined> = {}
const NAMES = ['R2_ENDPOINT', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'facts-acs-'))
  const { files } = groupByCounty(buildRecords(tables()), 2024, '2026-12-18T00:00:00Z')
  await mkdir(join(root, 'acs/v=2024/state=CA'), { recursive: true })
  await writeFile(join(root, files[0].path), files[0].body)
  await writeFile(join(root, 'current.json'), withAcsPointer(null, 2024))
  standIn = await startStandIn({ root, port: 0 })
  for (const name of NAMES) saved[name] = process.env[name]
  for (const name of NAMES) delete process.env[name]
  process.env.R2_ENDPOINT = standIn.url
  resetFactBucket()
})

after(async () => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
  resetFactBucket()
  await standIn.close()
  await rm(root, { recursive: true, force: true })
})

const home = (extra: Partial<Property>) => ({ state: 'CA', tract_geoid: '06067008140', ...extra }) as Property

test('provider: a known tract', async () => {
  resetFactBucket()
  const value = await loadTractStats(home({}))
  assert.equal(value?.text, 'Estimates for Census tract 81.40.')
  assert.equal(value?.items?.length, 8)
  assert.deepEqual(value?.items?.[2], { label: 'Median household income', value: '$80,670' })
  assert.equal(value?.asOf, '2026-12-18')
})

test('provider: unknown tract, missing county, no tract_geoid, bad geoid', async () => {
  resetFactBucket()
  assert.equal(await loadTractStats(home({ tract_geoid: '06067999999' })), null)
  assert.equal(await loadTractStats(home({ tract_geoid: '06068008140' })), null)
  assert.equal(await loadTractStats(home({ tract_geoid: null })), null)
  assert.equal(await loadTractStats(home({ tract_geoid: '6067008140' })), null)
})

test('provider: pointer without acs', async () => {
  await writeFile(join(root, 'current.json'), '{"acs":null,"addresses":null,"buildings":null,"places":null}\n')
  resetFactBucket()
  assert.equal(await loadTractStats(home({})), null)
  await writeFile(join(root, 'current.json'), withAcsPointer(null, 2024))
})

test('provider: store off', async () => {
  resetFactBucket()
  const endpoint = process.env.R2_ENDPOINT
  delete process.env.R2_ENDPOINT
  try {
    assert.equal(await loadTractStats(home({})), null)
  } finally {
    process.env.R2_ENDPOINT = endpoint
    resetFactBucket()
  }
})
