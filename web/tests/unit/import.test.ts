import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getAdapter } from '../../lib/listings/import/adapter.ts'
import { MemoryImportStore } from '../../lib/listings/import/memory-store.ts'
import { normaliseParcel } from '../../lib/listings/import/normalise.ts'
import { runImport } from '../../lib/listings/import/run.ts'
import { sampleAdapter } from '../../lib/listings/import/sample.ts'
import type { ParcelSourceAdapter } from '../../lib/listings/import/adapter.ts'
import type { PropertyUpsert } from '../../lib/listings/import/store.ts'
import type { ParcelRecord } from '../../lib/listings/types.ts'

const MARKET = { zip: '95610', city: 'Citrus Heights', city_slug: 'citrus-heights', state: 'CA', county: 'Sacramento', active: true }
const SAMPLE_PATH = new URL('../../data/sample/95610-parcels.json', import.meta.url)
const sampleFile = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')) as { notice: string; zip: string; parcels: Record<string, unknown>[] }

const PARCEL_KEYS = [
  'sourceRef', 'apn', 'addressLine', 'unit', 'city', 'state', 'zip', 'county', 'propertyType', 'beds', 'baths',
  'sqft', 'lotSqft', 'yearBuilt', 'lat', 'lng', 'sourceUpdatedAt', 'sales',
].sort()
const SALE_KEYS = ['saleDate', 'priceCents', 'docType'].sort()

function parcel(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceRef: 'x-1',
    apn: '999-0001',
    addressLine: '10 Testwick Way',
    unit: null,
    city: 'Anywhere',
    state: 'ca',
    zip: '95610',
    county: null,
    propertyType: 'single_family',
    beds: 3,
    baths: 2,
    sqft: 1500,
    lotSqft: 6000,
    yearBuilt: 1990,
    lat: null,
    lng: null,
    sourceUpdatedAt: '2026-12-01T00:00:00Z',
    sales: [{ saleDate: '2010-05-05', priceCents: 30000000, docType: 'Grant deed' }],
    ...over,
  }
}

function listAdapter(id: string, parcels: unknown[], sample = false): ParcelSourceAdapter {
  return {
    id,
    label: id,
    sample,
    async *fetch() {
      for (const item of parcels) yield item as ParcelRecord
    },
  }
}

const userRow = (over: Partial<PropertyUpsert> = {}): PropertyUpsert => ({
  zip: '95610', state: 'CA', city: 'Citrus Heights', city_slug: 'citrus-heights', address_line: '10 Testwick Way', unit: null,
  address_slug: '10-testwick-way', county: 'Sacramento', apn: null, lat: null, lng: null, property_type: 'other', beds: null,
  baths: null, sqft: null, lot_sqft: null, year_built: null, source: 'user', source_ref: null, source_updated_at: null,
  is_sample: false, ...over,
})

// --- normaliseParcel --------------------------------------------------------------

test('normaliseParcel builds a clean record and upper-cases the state', () => {
  const result = normaliseParcel(parcel({ addressLine: '  10   Testwick Way ', unit: ' ' }), '95610')
  assert.ok(result.ok)
  assert.equal(result.value.addressLine, '10 Testwick Way')
  assert.equal(result.value.state, 'CA')
  assert.equal(result.value.unit, null)
  assert.deepEqual(Object.keys(result.value).sort(), PARCEL_KEYS)
})

test('normaliseParcel drops owner and any other unknown keys', () => {
  const result = normaliseParcel(
    parcel({ ownerName: 'A Person', owner: 'B Person', mailingAddress: '1 Elsewhere', extra: 1, sales: [{ saleDate: '2010-05-05', priceCents: 5, docType: null, buyer: 'C' }] }),
    '95610',
  )
  assert.ok(result.ok)
  assert.deepEqual(Object.keys(result.value).sort(), PARCEL_KEYS)
  assert.deepEqual(Object.keys(result.value.sales[0]).sort(), SALE_KEYS)
  assert.doesNotMatch(JSON.stringify(result.value), /Person|Elsewhere|buyer/)
})

test('normaliseParcel rejects an unusable identity', () => {
  assert.equal(normaliseParcel(null, '95610').ok, false)
  assert.equal(normaliseParcel([], '95610').ok, false)
  assert.equal(normaliseParcel('text', '95610').ok, false)
  for (const over of [{ sourceRef: ' ' }, { addressLine: '' }, { city: '' }, { state: '' }, { state: 'California' }, { zip: '95621' }, { zip: undefined }]) {
    assert.equal(normaliseParcel(parcel(over), '95610').ok, false, JSON.stringify(over))
  }
  const wrongZip = normaliseParcel(parcel(), '95621')
  assert.ok(!wrongZip.ok && /95621/.test(wrongZip.reason))
  assert.equal(normaliseParcel(parcel({ addressLine: 'a'.repeat(201) }), '95610').ok, false)
})

test('normaliseParcel turns out-of-range optional facts into null, not failure', () => {
  const bad = normaliseParcel(
    parcel({ beds: -1, baths: 100, sqft: 0, lotSqft: -5, yearBuilt: 1699, lat: 200, lng: 'x', sourceUpdatedAt: 'not a date', propertyType: 'castle',
      sales: [{ saleDate: '2010-02-30', priceCents: 1 }, { saleDate: '2011-01-01', priceCents: 0, docType: ' ' }, 'junk'] }),
    '95610',
  )
  assert.ok(bad.ok)
  assert.deepEqual(
    [bad.value.beds, bad.value.baths, bad.value.sqft, bad.value.lotSqft, bad.value.yearBuilt, bad.value.lat, bad.value.lng, bad.value.sourceUpdatedAt],
    [null, null, null, null, null, null, null, null],
  )
  assert.equal(bad.value.propertyType, 'other')
  assert.deepEqual(bad.value.sales, [{ saleDate: '2011-01-01', priceCents: null, docType: null }])
})

test('normaliseParcel keeps boundary values', () => {
  const edge = normaliseParcel(parcel({ beds: 0, baths: 99.9, yearBuilt: 1700, sqft: 1, sales: 'nope' }), '95610')
  assert.ok(edge.ok)
  assert.deepEqual([edge.value.beds, edge.value.baths, edge.value.yearBuilt, edge.value.sqft], [0, 99.9, 1700, 1])
  assert.deepEqual(edge.value.sales, [])
  const top = normaliseParcel(parcel({ yearBuilt: 2100, baths: 99.95 }), '95610')
  assert.ok(top.ok)
  assert.equal(top.value.yearBuilt, 2100)
  const late = normaliseParcel(parcel({ yearBuilt: 2101 }), '95610')
  assert.ok(late.ok)
  assert.equal(late.value.yearBuilt, null)
})

// --- adapters and the sample file -------------------------------------------------

test('adapter registry', () => {
  assert.equal(getAdapter('sample'), sampleAdapter)
  assert.equal(sampleAdapter.sample, true)
  assert.throws(() => getAdapter('county-x'), /Unknown import adapter "county-x".*sample/)
})

test('the sample file: 24 fictional parcels that all pass normalisation', async () => {
  assert.equal(sampleFile.parcels.length, 24)
  assert.equal(sampleFile.zip, '95610')
  assert.match(sampleFile.notice, /Fictional sample data/)
  const slugs = new Set<string>()
  const refs = new Set<string>()
  for (const raw of sampleFile.parcels) {
    assert.deepEqual(Object.keys(raw).sort(), PARCEL_KEYS)
    for (const sale of raw.sales as Record<string, unknown>[]) assert.deepEqual(Object.keys(sale).sort(), SALE_KEYS)
    const result = normaliseParcel(raw, '95610')
    assert.ok(result.ok, JSON.stringify(result))
    const { addressSlug } = await import('../../lib/listings/slug.ts')
    slugs.add(addressSlug(result.value.addressLine, result.value.unit))
    refs.add(result.value.sourceRef)
    assert.match(result.value.sourceRef, /^sample-00(0[1-9]|1\d|2[0-4])$/)
    assert.match(result.value.apn ?? '', /^999-/)
    assert.equal(result.value.county, 'Sacramento')
    assert.equal(result.value.lat, null)
    assert.ok(result.value.sales.length >= 1 && result.value.sales.length <= 3)
    for (const sale of result.value.sales) assert.ok(sale.saleDate >= '1998-01-01' && sale.saleDate <= '2024-12-31')
    const houseNumber = Number(/^\d+/.exec(result.value.addressLine)![0])
    assert.ok(houseNumber >= 7000 && houseNumber <= 8499)
  }
  assert.equal(slugs.size, 24)
  assert.equal(refs.size, 24)
  assert.ok(slugs.has('7421-quillfeather-way'))
})

test('the sample file has the required mix', () => {
  const parcels = sampleFile.parcels as unknown as ParcelRecord[]
  const count = (type: string) => parcels.filter((p) => p.propertyType === type).length
  assert.equal(count('condo'), 3)
  assert.equal(count('townhouse'), 2)
  assert.equal(count('multi_family'), 1)
  assert.equal(count('manufactured'), 1)
  assert.equal(count('single_family'), 17)
  const units = parcels.filter((p) => p.unit).map((p) => `${p.addressLine}|${p.unit}`).sort()
  assert.equal(units.length, 2)
  assert.equal(units[0].split('|')[0], units[1].split('|')[0])
  assert.deepEqual(units.map((u) => u.split('|')[1]), ['Unit A', 'Unit B'])
  assert.equal(parcels.filter((p) => p.beds === 0 && p.propertyType === 'condo').length, 1)
  assert.ok(parcels.every((p) => p.beds === null || (p.beds >= 0 && p.beds <= 5)))
  assert.ok(parcels.every((p) => p.sqft! >= 480 && p.sqft! <= 2900))
  assert.ok(parcels.every((p) => p.yearBuilt === null || (p.yearBuilt >= 1955 && p.yearBuilt <= 2008)))
  assert.ok(parcels.every((p) => p.baths === null || Number.isInteger(p.baths * 2)))
  assert.equal(parcels.filter((p) => p.baths === null || p.yearBuilt === null).length, 2)
  const undisclosed = parcels.flatMap((p) => p.sales).filter((s) => s.priceCents === null)
  assert.deepEqual(undisclosed.map((s) => s.docType), ['Non-disclosed transfer'])
  const text = readFileSync(SAMPLE_PATH, 'utf8')
  assert.doesNotMatch(text, /owner/i)
  assert.doesNotMatch(text, /(?<!\d)\d{3}[-. ]\d{3}[-. ]\d{4}(?!\d)/)
})

test('the sample adapter yields its parcels for 95610 and nothing for other ZIPs', async () => {
  const yielded: ParcelRecord[] = []
  for await (const record of sampleAdapter.fetch({ zip: '95610' })) yielded.push(record)
  assert.equal(yielded.length, 24)
  for await (const record of sampleAdapter.fetch({ zip: '95621' })) assert.fail(`unexpected ${record.sourceRef}`)
})

// --- runImport --------------------------------------------------------------------

test('first run inserts 24, second run inserts 0 and keeps every slug', async () => {
  const store = new MemoryImportStore([MARKET])
  const first = await runImport({ adapter: sampleAdapter, zip: '95610', store })
  assert.deepEqual(first.counts, { seen: 24, inserted: 24, updated: 0, adopted: 0, skipped: 0, sales: first.counts.sales })
  assert.ok(first.counts.sales >= 24)
  const slugs = store.properties().map((row) => [row.source_ref, row.address_slug])
  assert.equal(new Set(slugs.map(([, slug]) => slug)).size, 24)
  assert.ok(store.properties().every((row) => row.is_sample && row.source === 'sample'))
  assert.ok(store.properties().every((row) => row.city === 'Citrus Heights' && row.city_slug === 'citrus-heights' && row.state === 'CA' && row.county === 'Sacramento'))

  const second = await runImport({ adapter: sampleAdapter, zip: '95610', store })
  assert.deepEqual(second.counts, { seen: 24, inserted: 0, updated: 24, adopted: 0, skipped: 0, sales: first.counts.sales })
  assert.deepEqual(store.properties().map((row) => [row.source_ref, row.address_slug]), slugs)
  assert.equal(store.properties().length, 24)
  const some = store.properties()[0]
  assert.equal(store.sales(some.id).length, sampleFile.parcels[0].sales instanceof Array ? (sampleFile.parcels[0].sales as unknown[]).length : -1)
  assert.deepEqual(store.runs().map((run) => run.status), ['succeeded', 'succeeded'])
  assert.equal(store.runs()[0].counts.inserted, 24)
})

test('a re-import keeps the slug even when the address changes', async () => {
  const store = new MemoryImportStore([MARKET])
  await runImport({ adapter: listAdapter('county', [parcel()]), zip: '95610', store })
  const before = store.properties()[0]
  await runImport({ adapter: listAdapter('county', [parcel({ addressLine: '10 Renamed Way', beds: 4 })]), zip: '95610', store })
  const after = store.properties()[0]
  assert.equal(after.id, before.id)
  assert.equal(after.address_slug, '10-testwick-way')
  assert.equal(after.address_line, '10 Renamed Way')
  assert.equal(after.beds, 4)
})

test('city, state and county come from the market, not the record', async () => {
  const store = new MemoryImportStore([MARKET])
  await runImport({ adapter: listAdapter('county', [parcel({ city: 'Elsewhere', state: 'nv', county: 'Other' })]), zip: '95610', store })
  const row = store.properties()[0]
  assert.deepEqual([row.city, row.city_slug, row.state, row.county], ['Citrus Heights', 'citrus-heights', 'CA', 'Sacramento'])
  assert.equal(row.is_sample, false)
})

test('adoption keeps the id of a user-created home and its listings stay attached', async () => {
  const store = new MemoryImportStore([MARKET])
  const userId = await store.insertProperty(userRow())
  const result = await runImport({ adapter: listAdapter('county', [parcel()]), zip: '95610', store })
  assert.deepEqual(result.counts, { seen: 1, inserted: 0, updated: 0, adopted: 1, skipped: 0, sales: 1 })
  assert.equal(store.properties().length, 1)
  const row = store.property(userId)!
  assert.deepEqual([row.source, row.source_ref, row.beds, row.sqft, row.address_slug], ['county', 'x-1', 3, 1500, '10-testwick-way'])
  assert.equal(store.sales(userId).length, 1)
  // Next run finds it by source and updates it.
  const again = await runImport({ adapter: listAdapter('county', [parcel()]), zip: '95610', store })
  assert.deepEqual([again.counts.adopted, again.counts.updated, again.counts.inserted], [0, 1, 0])
})

test('a slug collision between two imported rows gets -2, then -3', async () => {
  const store = new MemoryImportStore([MARKET])
  const adapter = listAdapter('county', [parcel({ sourceRef: 'a' }), parcel({ sourceRef: 'b' }), parcel({ sourceRef: 'c' })])
  const result = await runImport({ adapter, zip: '95610', store })
  assert.equal(result.counts.inserted, 3)
  assert.deepEqual(
    store.properties().map((row) => row.address_slug),
    ['10-testwick-way', '10-testwick-way-2', '10-testwick-way-3'],
  )
  await runImport({ adapter, zip: '95610', store })
  assert.deepEqual(
    store.properties().map((row) => row.address_slug),
    ['10-testwick-way', '10-testwick-way-2', '10-testwick-way-3'],
  )
})

test('sales are replaced per source and other sources are left alone', async () => {
  const store = new MemoryImportStore([MARKET])
  await runImport({ adapter: listAdapter('county', [parcel()]), zip: '95610', store })
  const id = store.properties()[0].id
  await store.replaceSales(id, 'other', [{ saleDate: '2001-01-01', priceCents: 100, docType: null }])
  await runImport({ adapter: listAdapter('county', [parcel({ sales: [{ saleDate: '2015-05-05', priceCents: 7, docType: 'Deed' }] })]), zip: '95610', store })
  assert.deepEqual(store.sales(id).map((sale) => [sale.source, sale.saleDate]), [['other', '2001-01-01'], ['county', '2015-05-05']])
})

test('a bad record is skipped, counted and logged; the run still succeeds', async () => {
  const store = new MemoryImportStore([MARKET])
  const lines: string[] = []
  const adapter = listAdapter('county', [
    parcel({ sourceRef: 'ok-1' }),
    parcel({ sourceRef: 'bad-zip', zip: '90210' }),
    parcel({ sourceRef: 'no-slug', addressLine: '###' }),
    parcel({ sourceRef: 'reserved', addressLine: 'Rentals' }),
    'junk',
    parcel({ sourceRef: 'ok-2', addressLine: '12 Testwick Way' }),
  ])
  const result = await runImport({ adapter, zip: '95610', store, log: (line) => lines.push(line) })
  assert.deepEqual(result.counts, { seen: 6, inserted: 2, updated: 0, adopted: 0, skipped: 4, sales: 2 })
  assert.equal(lines.length, 4)
  assert.ok(lines.some((line) => /bad-zip/.test(line)))
  assert.ok(lines.some((line) => /no-slug/.test(line)))
  assert.equal(store.runs()[0].status, 'succeeded')
})

test('an unknown or inactive market throws before a run starts', async () => {
  const none = new MemoryImportStore([])
  await assert.rejects(() => runImport({ adapter: sampleAdapter, zip: '95610', store: none }), /No market for ZIP 95610/)
  assert.equal(none.runs().length, 0)
  const off = new MemoryImportStore([{ ...MARKET, active: false }])
  await assert.rejects(() => runImport({ adapter: sampleAdapter, zip: '95610', store: off }), /not active/)
  assert.equal(off.runs().length, 0)
})

test('a failing store marks the run failed and rethrows', async () => {
  class FailingStore extends MemoryImportStore {
    override async insertProperty(): Promise<string> {
      throw new Error('disk full')
    }
  }
  const store = new FailingStore([MARKET])
  await assert.rejects(() => runImport({ adapter: sampleAdapter, zip: '95610', store }), /disk full/)
  const [run] = store.runs()
  assert.equal(run.status, 'failed')
  assert.equal(run.error, 'disk full')
  assert.equal(run.counts.seen, 1)
})

test('an adapter that throws mid-stream fails the run', async () => {
  const adapter: ParcelSourceAdapter = {
    id: 'flaky',
    label: 'flaky',
    async *fetch() {
      yield parcel() as unknown as ParcelRecord
      throw new Error('connection reset')
    },
  }
  const store = new MemoryImportStore([MARKET])
  await assert.rejects(() => runImport({ adapter, zip: '95610', store }), /connection reset/)
  assert.equal(store.runs()[0].status, 'failed')
  assert.equal(store.runs()[0].counts.inserted, 1)
})
