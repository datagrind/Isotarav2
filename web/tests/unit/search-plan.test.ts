import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AddressStoreError, type AddressHit } from '../../lib/listings/addresses/index.ts'
import { planSearchWith, resolvePlaceWith, type CityRow, type PlanDeps } from '../../components/listings/browse/search-plan-core.ts'
import type { ParsedSearch } from '../../components/listings/browse/search-params.ts'
import type { Market, Property } from '../../lib/listings/types.ts'

const hit = (over: Partial<AddressHit> = {}): AddressHit => ({
  state: 'CA',
  citySlug: 'citrus-heights',
  city: 'Citrus Heights',
  countyFips: '06067',
  county: 'Sacramento County',
  key: '7501-sunrise-boulevard',
  number: '7501',
  street: 'Sunrise Blvd',
  addressLine: '7501 Sunrise Blvd',
  addressSlug: '7501-sunrise-blvd',
  zip: '95610',
  lat: 0,
  lon: 0,
  units: 1,
  tractGeoid: null,
  src: 'x',
  ...over,
})

const home = (id: string, over: Partial<Property> = {}): Property =>
  ({ id, state: 'CA', city_slug: 'citrus-heights', address_key: `key-${id}`, zip: '95610', address_line: `${id} Main St`, ...over }) as Property

const market = (over: Partial<Market> = {}): Market => ({
  zip: '95610',
  city: 'Citrus Heights',
  city_slug: 'citrus-heights',
  state: 'CA',
  county: null,
  active: true,
  created_at: '',
  ...over,
})

type Calls = Record<string, unknown[][]>

/** Fake reader and database; `calls` records what the plan asked for. */
function fakes(over: Partial<PlanDeps> = {}): { deps: PlanDeps; calls: Calls } {
  const calls: Calls = {}
  const note = <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
    (...args: A): R => {
      ;(calls[name] ??= []).push(args)
      return fn(...args)
    }
  const base: PlanDeps = {
    lookupZip: async (zip: string) =>
      zip === '95610' ? { state: 'CA', cities: [{ slug: 'citrus-heights', name: 'Citrus Heights' }, { slug: 'orangevale', name: 'Orangevale' }] } : null,
    getCityInfo: async (state: string, slug: string) => (state === 'CA' && slug === 'san-diego' ? { name: 'San Diego' } : null),
    searchAddresses: async () => ({ place: null, hits: [] as AddressHit[] }),
    suggestAddresses: async () => [] as AddressHit[],
    cityRows: async () => [] as CityRow[],
    activeMarkets: async () => [] as Market[],
    findHomes: async () => [] as Property[],
    homesAt: async () => [] as Property[],
    ...over,
  }
  const deps = Object.fromEntries(Object.entries(base).map(([name, fn]) => [name, note(name, fn as (...args: unknown[]) => unknown)])) as unknown as PlanDeps
  return { deps, calls }
}

const parsed = (over: Partial<ParsedSearch> = {}): ParsedSearch => ({
  kind: 'rent',
  explicitKind: undefined,
  city: '',
  zipParam: '',
  min: undefined,
  max: undefined,
  beds: undefined,
  baths: undefined,
  q: '',
  page: 1,
  ...over,
})

const storeDown = async (): Promise<never> => {
  throw new AddressStoreError('down')
}

// --- resolvePlace --------------------------------------------------------------------------------

test('resolvePlace rule 1: five digits go to the ZIP reference and take its first city', async () => {
  const { deps } = fakes()
  assert.deepEqual(await resolvePlaceWith(deps, '95610'), { state: 'CA', zip: '95610', citySlug: 'citrus-heights', city: 'Citrus Heights' })
  assert.equal(await resolvePlaceWith(deps, '00000'), null)
  assert.equal(await resolvePlaceWith(deps, '   '), null)
})

test('resolvePlace rule 1: a ZIP the reader does not know can still be a market of the database', async () => {
  const { deps } = fakes({ activeMarkets: async () => [market({ zip: '94105', city: 'San Francisco', city_slug: 'san-francisco' })] })
  assert.deepEqual(await resolvePlaceWith(deps, '94105'), { state: 'CA', zip: '94105', citySlug: 'san-francisco', city: 'San Francisco' })
})

test('resolvePlace rule 2: text that ends in a state is a city of that state, named as the files name it', async () => {
  const { deps, calls } = fakes()
  assert.deepEqual(await resolvePlaceWith(deps, 'San Diego, CA'), { state: 'CA', city: 'San Diego', citySlug: 'san-diego' })
  assert.deepEqual(await resolvePlaceWith(deps, 'san diego ca'), { state: 'CA', city: 'San Diego', citySlug: 'san-diego' })
  assert.deepEqual(calls.getCityInfo?.[0], ['CA', 'san-diego'])
})

test('resolvePlace rule 2: a city with a row of public_cities or an active market counts, with the row\'s name', async () => {
  const rows = fakes({ cityRows: async () => [{ state: 'TX', city_slug: 'bastrop', city: 'Bastrop', listing_count: 0 }] })
  assert.deepEqual(await resolvePlaceWith(rows.deps, 'bastrop, tx'), { state: 'TX', city: 'Bastrop', citySlug: 'bastrop' })
  const markets = fakes({ activeMarkets: async () => [market()] })
  assert.deepEqual(await resolvePlaceWith(markets.deps, 'Citrus Heights, CA'), { state: 'CA', city: 'Citrus Heights', citySlug: 'citrus-heights' })
  // The state of the text must match: a row of another state is not that city.
  assert.equal(await resolvePlaceWith(markets.deps, 'Citrus Heights, NV'), null)
})

test('resolvePlace rule 2: nothing found for "city, state" falls to rule 3 with the whole text', async () => {
  // "Indiana PA" reads as the city "Indiana" in PA first; nothing is found, so the whole text is the city.
  const all: CityRow[] = [{ state: 'PA', city_slug: 'indiana-pa', city: 'Indiana PA', listing_count: 2 }]
  const rows = fakes({ cityRows: async (slug) => all.filter((row) => row.city_slug === slug) })
  assert.deepEqual(await resolvePlaceWith(rows.deps, 'Indiana PA'), { state: 'PA', city: 'Indiana PA', citySlug: 'indiana-pa' })
})

test('resolvePlace rule 3: a city name alone takes the row with the most listings, ties go to the smaller state', async () => {
  const rows: CityRow[] = [
    { state: 'OR', city_slug: 'springfield', city: 'Springfield', listing_count: 3 },
    { state: 'MO', city_slug: 'springfield', city: 'Springfield', listing_count: 3 },
    { state: 'IL', city_slug: 'springfield', city: 'Springfield', listing_count: 1 },
  ]
  const { deps } = fakes({ cityRows: async () => rows })
  assert.deepEqual(await resolvePlaceWith(deps, 'Springfield'), { state: 'MO', city: 'Springfield', citySlug: 'springfield' })
  const more = fakes({ cityRows: async () => [...rows, { state: 'IL', city_slug: 'springfield', city: 'Springfield', listing_count: 9 }] })
  assert.equal((await resolvePlaceWith(more.deps, 'springfield'))?.state, 'IL')
})

test('resolvePlace rule 3: else an active market, else null', async () => {
  const { deps } = fakes({ activeMarkets: async () => [market({ state: 'NV' }), market({ state: 'CA', zip: '95621' })] })
  assert.equal((await resolvePlaceWith(deps, 'citrus heights'))?.state, 'CA')
  assert.equal(await resolvePlaceWith(deps, 'Nowhereville'), null)
  assert.equal(await resolvePlaceWith(fakes().deps, 'Nowhereville, ZZ'), null)
})

test('resolvePlace rule 4: an address store error is swallowed and the database decides alone', async () => {
  const { deps } = fakes({
    lookupZip: storeDown,
    getCityInfo: storeDown,
    cityRows: async () => [{ state: 'CA', city_slug: 'citrus-heights', city: 'Citrus Heights', listing_count: 1 }],
    activeMarkets: async () => [market()],
  })
  assert.equal((await resolvePlaceWith(deps, 'Citrus Heights, CA'))?.city, 'Citrus Heights')
  assert.equal((await resolvePlaceWith(deps, 'citrus heights'))?.state, 'CA')
  assert.equal((await resolvePlaceWith(deps, '95610'))?.state, 'CA')
  assert.equal(await resolvePlaceWith(deps, '90210'), null)
})

test('resolvePlace: an error that is not a store error is not hidden', async () => {
  const { deps } = fakes({ getCityInfo: async () => Promise.reject(new TypeError('bug')) })
  await assert.rejects(resolvePlaceWith(deps, 'San Diego, CA'), TypeError)
})

// --- planSearch ----------------------------------------------------------------------------------

test('plan step 1: a place text that names nothing is an unknown place, with no results and no reader call', async () => {
  const { deps, calls } = fakes()
  const plan = await planSearchWith(deps, parsed({ city: 'Nowhereville', q: '7501 sunrise' }))
  assert.equal(plan.unknownPlace, true)
  assert.equal(plan.place, null)
  assert.deepEqual([plan.homes, plan.addresses], [[], []])
  assert.equal(plan.address, '7501 sunrise')
  assert.equal(calls.findHomes, undefined)
  assert.equal(calls.suggestAddresses, undefined)
  assert.equal((await planSearchWith(deps, parsed({ zipParam: '00000' }))).unknownPlace, true)
})

test('plan step 2: a q of five digits is a ZIP, or an unknown place', async () => {
  const { deps } = fakes()
  const found = await planSearchWith(deps, parsed({ q: '95610' }))
  assert.equal(found.place?.zip, '95610')
  assert.equal(found.address, '')
  assert.equal(found.unknownPlace, false)
  assert.deepEqual(found.filters, { kind: 'rent', state: 'CA', zip: '95610' })
  const unknown = await planSearchWith(deps, parsed({ q: '00000' }))
  assert.equal(unknown.unknownPlace, true)
  assert.deepEqual([unknown.homes, unknown.addresses], [[], []])
})

test('plan step 2: a q that does not start with a digit is a place when it names one, else a street text', async () => {
  const { deps, calls } = fakes()
  const city = await planSearchWith(deps, parsed({ q: 'San Diego, CA' }))
  assert.equal(city.place?.citySlug, 'san-diego')
  assert.equal(city.address, '')
  assert.equal(calls.findHomes, undefined)
  assert.deepEqual(city.filters, { kind: 'rent', state: 'CA', citySlug: 'san-diego' })

  const street = await planSearchWith(deps, parsed({ q: 'Quillfeather' }))
  assert.equal(street.place, null)
  assert.equal(street.unknownPlace, false)
  assert.equal(street.address, 'Quillfeather')
  assert.equal(street.filters.q, 'Quillfeather')
  assert.deepEqual(calls.findHomes?.[0], ['Quillfeather', {}, 10])
})

test('plan step 2: a q that starts with a digit is a whole address: the place comes from the reader, the listing text filter is dropped', async () => {
  const first = hit()
  const { deps, calls } = fakes({
    searchAddresses: async () => ({ place: { state: 'CA', zip: '95610' }, hits: [first, hit({ key: '7501-sunrise-court', addressLine: '7501 Sunrise Ct', addressSlug: '7501-sunrise-ct' })] }),
  })
  const plan = await planSearchWith(deps, parsed({ q: '7501 sunrise 95610', min: 1000 }))
  assert.deepEqual(plan.place, { state: 'CA', zip: '95610', city: 'Citrus Heights' })
  assert.equal(plan.address, '7501 sunrise 95610')
  assert.equal('q' in plan.filters, false)
  assert.deepEqual(plan.filters, { kind: 'rent', state: 'CA', zip: '95610', minPriceCents: 100_000 })
  assert.deepEqual(calls.findHomes, [['7501 sunrise', { state: 'CA' }, 50]], 'the homes are searched by the street part only, in the ZIP')
  assert.deepEqual(plan.addresses, [
    { line: '7501 Sunrise Blvd', cityLine: 'Citrus Heights, CA 95610', path: '/ca/citrus-heights/7501-sunrise-blvd' },
    { line: '7501 Sunrise Ct', cityLine: 'Citrus Heights, CA 95610', path: '/ca/citrus-heights/7501-sunrise-ct' },
  ])
  assert.equal(plan.addressNote, 'none')
})

test('plan step 2: the city name of a whole-address place comes from the first hit, else the ZIP reference, else the city info', async () => {
  const fromZip = fakes({ searchAddresses: async () => ({ place: { state: 'CA', zip: '95610', citySlug: 'orangevale' }, hits: [] }) })
  assert.equal((await planSearchWith(fromZip.deps, parsed({ q: '1 main 95610' }))).place?.city, 'Orangevale')
  const fromInfo = fakes({ searchAddresses: async () => ({ place: { state: 'CA', citySlug: 'san-diego' }, hits: [] }) })
  assert.deepEqual((await planSearchWith(fromInfo.deps, parsed({ q: '1 main san diego ca' }))).place, { state: 'CA', citySlug: 'san-diego', city: 'San Diego' })
})

test('plan step 2: a whole address the reader cannot place has no place and asks for one', async () => {
  const { deps, calls } = fakes()
  const plan = await planSearchWith(deps, parsed({ q: '7501 sunrise blvd' }))
  assert.equal(plan.place, null)
  assert.equal(plan.addressNote, 'need-place')
  assert.deepEqual(calls.findHomes?.[0], ['7501 sunrise blvd', {}, 10], 'homes with a row are still looked up')
  assert.equal(plan.filters.q, '7501 sunrise blvd')
})

test('plan step 3: a place and an address that starts with a digit suggest addresses, by ZIP or by city', async () => {
  const { deps, calls } = fakes({ suggestAddresses: async () => [hit()] })
  const byZip = await planSearchWith(deps, parsed({ city: '95610', q: '7501 sunr' }))
  assert.deepEqual(calls.suggestAddresses?.[0], [{ zip: '95610' }, '7501 sunr', 10])
  assert.equal(byZip.addresses.length, 1)
  assert.deepEqual(byZip.filters, { kind: 'rent', state: 'CA', zip: '95610', q: '7501 sunr' })
  await planSearchWith(deps, parsed({ city: 'San Diego, CA', q: '1 main' }))
  assert.deepEqual(calls.suggestAddresses?.[1], [{ state: 'CA', citySlug: 'san-diego' }, '1 main', 10])
  await planSearchWith(deps, parsed({ city: 'San Diego, CA', q: 'Main' }))
  assert.equal(calls.suggestAddresses?.length, 2, 'a street text without a house number is not suggested')
})

test('plan step 4: homes with a row come from the text match and from the hits, none twice', async () => {
  const a = home('a')
  const b = home('b', { address_key: '7501-sunrise-boulevard' })
  const { deps, calls } = fakes({
    suggestAddresses: async () => [hit()],
    findHomes: async () => [a, b],
    homesAt: async () => [b],
  })
  const plan = await planSearchWith(deps, parsed({ city: 'San Diego, CA', q: '7501 sunr' }))
  assert.deepEqual(plan.homes.map((row) => row.id), ['a', 'b'])
  assert.deepEqual(calls.findHomes?.[0], ['7501 sunr', { state: 'CA', citySlug: 'san-diego' }, 10])
  // the hit's key, then the key of the typed text in the place's city
  assert.deepEqual(calls.homesAt?.[0], [[
    { state: 'CA', citySlug: 'citrus-heights', key: '7501-sunrise-boulevard' },
    { state: 'CA', citySlug: 'san-diego', key: '7501-sunr' },
  ]])
})

test('plan step 4: a ZIP place reads the state for typed text and keeps the homes of that ZIP', async () => {
  const { deps, calls } = fakes({ findHomes: async () => [home('in'), home('out', { zip: '95621' })] })
  const plan = await planSearchWith(deps, parsed({ city: '95610', q: 'Quill' }))
  assert.deepEqual(calls.findHomes?.[0]?.slice(0, 2), ['Quill', { state: 'CA' }])
  assert.deepEqual(plan.homes.map((row) => row.id), ['in'])
})

test('plan step 5: an address with a row is a home, not an address result', async () => {
  const withRow = home('h', { address_key: '7501-sunrise-boulevard' })
  const { deps } = fakes({
    suggestAddresses: async () => [hit(), hit({ key: '7503-sunrise-boulevard', addressLine: '7503 Sunrise Blvd', addressSlug: '7503-sunrise-blvd', zip: '' })],
    homesAt: async () => [withRow],
  })
  const plan = await planSearchWith(deps, parsed({ city: '95610', q: '75' }))
  assert.deepEqual(plan.homes.map((row) => row.id), ['h'])
  assert.deepEqual(plan.addresses, [{ line: '7503 Sunrise Blvd', cityLine: 'Citrus Heights, CA', path: '/ca/citrus-heights/7503-sunrise-blvd' }])
})

test('plan step 6: the note says what is missing', async () => {
  const none = await planSearchWith(fakes().deps, parsed({ city: 'San Diego, CA', q: '12 nowhere' }))
  assert.equal(none.addressNote, 'none')
  const number = await planSearchWith(fakes().deps, parsed({ city: 'San Diego, CA', q: 'Nowhere road' }))
  assert.equal(number.addressNote, 'need-number')
  const found = await planSearchWith(fakes({ findHomes: async () => [home('x')] }).deps, parsed({ q: 'Quill' }))
  assert.equal(found.addressNote, 'none', 'a street text that finds a home needs no number')
  const place = await planSearchWith(fakes().deps, parsed({ q: '12 nowhere road' }))
  assert.equal(place.addressNote, 'need-place')
  const empty = await planSearchWith(fakes().deps, parsed({ city: 'San Diego, CA' }))
  assert.equal(empty.addressNote, 'none')
})

test('plan step 6: a reader that throws leaves the rest of the page and says it is unavailable', async () => {
  const suggest = fakes({ suggestAddresses: storeDown, findHomes: async () => [home('x')] })
  const plan = await planSearchWith(suggest.deps, parsed({ city: 'San Diego, CA', q: '12 main' }))
  assert.equal(plan.addressNote, 'unavailable')
  assert.deepEqual(plan.addresses, [])
  assert.equal(plan.homes.length, 1)
  assert.equal(plan.unknownPlace, false)
  const search = fakes({ searchAddresses: storeDown })
  const whole = await planSearchWith(search.deps, parsed({ q: '12 main st san diego ca' }))
  assert.equal(whole.addressNote, 'unavailable')
  assert.equal(whole.filters.q, '12 main st san diego ca')
})

test('plan step 7: kind, prices, beds and baths become filters; a ZIP place filters by ZIP, a city place by city', async () => {
  const { deps } = fakes()
  const plan = await planSearchWith(deps, parsed({ kind: 'sale', city: 'San Diego, CA', min: 100, max: 2500, beds: 4, baths: 1.5 }))
  assert.deepEqual(plan.filters, { kind: 'sale', state: 'CA', citySlug: 'san-diego', minPriceCents: 10_000, maxPriceCents: 250_000, minBeds: 4, minBaths: 1.5 })
  const two = await planSearchWith(deps, parsed({ zipParam: '95610', beds: 2 }))
  assert.deepEqual(two.filters, { kind: 'rent', state: 'CA', zip: '95610', beds: 2 })
  const studio = await planSearchWith(deps, parsed({ beds: 0 }))
  assert.deepEqual(studio.filters, { kind: 'rent', beds: 0 })
})

// --- a whole address in `q` that the address files do not know ------------------------------------

const hawaii = async (zip: string) => (zip === '96815' ? { state: 'HI', cities: [{ slug: 'honolulu', name: 'Honolulu' }] } : null)

test('whole address 1: a ZIP of a state without address files gives the place, the street and the homes of that ZIP', async () => {
  const { deps } = fakes({
    lookupZip: hawaii,
    findHomes: async () => [home('k1', { state: 'HI', city_slug: 'honolulu', zip: '96815', address_line: '2301 Kalakaua Ave' }), home('k2', { state: 'HI', zip: '96816' })],
  })
  const plan = await planSearchWith(deps, parsed({ q: '2301 Kalakaua Ave 96815' }))
  assert.deepEqual(plan.place, { state: 'HI', zip: '96815', citySlug: 'honolulu', city: 'Honolulu' })
  assert.deepEqual(plan.homes.map((row) => row.id), ['k1'])
  assert.equal(plan.street, '2301 Kalakaua Ave')
  assert.equal(plan.address, '2301 Kalakaua Ave 96815')
  assert.equal(plan.addressNote, 'none')
  assert.equal(plan.filters.q, undefined)
})

test('whole address 2: a place found by the files also finds the homes with a row in that ZIP', async () => {
  const { deps, calls } = fakes({
    searchAddresses: async () => ({ place: { state: 'CA', citySlug: 'citrus-heights', zip: '95610' }, hits: [] as AddressHit[] }),
    findHomes: async () => [home('u1', { source: 'user' } as Partial<Property>), home('other', { zip: '95841' })],
  })
  const plan = await planSearchWith(deps, parsed({ q: '12 Nowhere Road 95610' }))
  assert.deepEqual(plan.homes.map((row) => row.id), ['u1'])
  assert.equal(plan.street, '12 Nowhere Road')
  assert.deepEqual(calls.findHomes?.[0], ['12 Nowhere Road', { state: 'CA' }, 50])
})

const denver = async (slug: string): Promise<CityRow[]> => (slug === 'denver' ? [{ state: 'CO', city_slug: 'denver', city: 'Denver', listing_count: 1 }] : [])

test('whole address 3: "street, city, state" in a state without files resolves the city after the comma', async () => {
  const { deps, calls } = fakes({ cityRows: denver, findHomes: async () => [home('d1', { state: 'CO', city_slug: 'denver' })] })
  const plan = await planSearchWith(deps, parsed({ q: '55 Main St, Denver, CO' }))
  assert.deepEqual(plan.place, { state: 'CO', city: 'Denver', citySlug: 'denver' })
  assert.equal(plan.street, '55 Main St')
  assert.deepEqual(plan.homes.map((row) => row.id), ['d1'])
  assert.deepEqual(calls.findHomes?.[0], ['55 Main St', { state: 'CO', citySlug: 'denver' }, 10])
})

test('whole address 4: the same without a comma resolves the city through the runs of words', async () => {
  const { deps, calls } = fakes({ cityRows: denver })
  const plan = await planSearchWith(deps, parsed({ q: '55 Main St Denver CO' }))
  assert.deepEqual(plan.place, { state: 'CO', city: 'Denver', citySlug: 'denver' })
  assert.equal(plan.street, '55 Main St')
  assert.deepEqual(calls.findHomes?.[0], ['55 Main St', { state: 'CO', citySlug: 'denver' }, 10])
})

test('whole address 5: a city that resolves nowhere leaves no place and says the area may not be covered', async () => {
  const { deps } = fakes({ cityRows: denver })
  const plan = await planSearchWith(deps, parsed({ q: '55 Main St, Nowhereville, CO' }))
  assert.equal(plan.place, null)
  assert.deepEqual(plan.homes, [])
  assert.equal(plan.unknownPlace, false)
  assert.equal(plan.addressNote, 'none')
})

test('whole address 6: the city words of the text are not part of the street', async () => {
  const { deps } = fakes()
  const plan = await planSearchWith(deps, parsed({ q: '12 Nowhere Road Citrus Heights 95610' }))
  assert.equal(plan.place?.zip, '95610')
  assert.equal(plan.street, '12 Nowhere Road')
  const files = fakes({ searchAddresses: async () => ({ place: { state: 'CA', citySlug: 'citrus-heights', zip: '95610' }, hits: [] as AddressHit[] }) })
  assert.equal((await planSearchWith(files.deps, parsed({ q: '12 Nowhere Road Citrus Heights 95610' }))).street, '12 Nowhere Road')
})

test('whole address 7: text with no place in it is unchanged and asks for a place', async () => {
  const plan = await planSearchWith(fakes().deps, parsed({ q: '12 Nowhere Road' }))
  assert.equal(plan.addressNote, 'need-place')
  assert.equal(plan.place, null)
  assert.equal(plan.street, '12 Nowhere Road')
})

// --- a whole address finds a row stored under another spelling (the key of what was typed) ---------

/** A database with these rows: `homesAt` answers the rows whose key is asked for, as the real one does. */
const rowsAt = (rows: Property[]) => async (keys: { state: string; citySlug: string; key: string }[]): Promise<Property[]> =>
  rows.filter((row) => keys.some((k) => k.state === row.state && k.citySlug === row.city_slug && k.key === row.address_key))

const sunriseRow = home('r1', { address_line: '7501 Sunrise Boulevard', address_key: '7501-sunrise-blvd' })
const sunriseHit = hit({ key: '7501-sunrise-blvd' })
const citrusPlace = { state: 'CA', citySlug: 'citrus-heights', zip: '95610' }

test('whole address 8: ZIP form, a file hit and a row at another spelling: the home once, the file address not again', async () => {
  const { deps, calls } = fakes({
    searchAddresses: async () => ({ place: citrusPlace, hits: [sunriseHit] }),
    homesAt: rowsAt([sunriseRow]),
  })
  const plan = await planSearchWith(deps, parsed({ q: '7501 sunrise boulevard 95610' }))
  assert.deepEqual(plan.homes.map((row) => row.id), ['r1'])
  assert.deepEqual(plan.addresses, [])
  assert.equal(calls.homesAt?.length, 1, 'one database call')
  assert.deepEqual(calls.homesAt?.[0], [[
    { state: 'CA', citySlug: 'citrus-heights', key: '7501-sunrise-blvd' },
    { state: 'CA', citySlug: 'orangevale', key: '7501-sunrise-blvd' },
  ]])
})

test('whole address 9: "street, city, state" form, a file hit and a row at another spelling: the home once, the file address not again', async () => {
  const { deps, calls } = fakes({
    searchAddresses: async () => ({ place: { state: 'CA', citySlug: 'citrus-heights' }, hits: [sunriseHit] }),
    homesAt: rowsAt([sunriseRow]),
  })
  const plan = await planSearchWith(deps, parsed({ q: '7501 sunrise boulevard, citrus heights, ca' }))
  assert.deepEqual(plan.homes.map((row) => row.id), ['r1'])
  assert.deepEqual(plan.addresses, [])
  assert.equal(calls.homesAt?.length, 1)
  assert.deepEqual(calls.homesAt?.[0], [[{ state: 'CA', citySlug: 'citrus-heights', key: '7501-sunrise-blvd' }]])
})

const honoluluRow = home('h1', { state: 'HI', city_slug: 'honolulu', zip: '96815', address_line: '6603 Kapiolani Blvd', address_key: '6603-kapiolani-blvd' })
const twoCityHawaii = async (zip: string) =>
  zip === '96815' ? { state: 'HI', cities: [{ slug: 'honolulu', name: 'Honolulu' }, { slug: 'waikiki', name: 'Waikiki' }] } : null

test('whole address 10: no address files, ZIP form: the key of the typed text is asked for in each city of the ZIP and the home is listed', async () => {
  const { deps, calls } = fakes({ lookupZip: twoCityHawaii, homesAt: rowsAt([honoluluRow]) })
  const plan = await planSearchWith(deps, parsed({ q: '6603 kapiolani boulevard 96815' }))
  assert.deepEqual(calls.homesAt, [[[
    { state: 'HI', citySlug: 'honolulu', key: '6603-kapiolani-blvd' },
    { state: 'HI', citySlug: 'waikiki', key: '6603-kapiolani-blvd' },
  ]]])
  assert.deepEqual(plan.homes.map((row) => row.id), ['h1'])
  assert.deepEqual(plan.addresses, [])
})

test('whole address 11: no address files, "street, city, state" form: one candidate, that city, and the home is listed', async () => {
  const { deps, calls } = fakes({
    getCityInfo: async (state: string, slug: string) => (state === 'HI' && slug === 'honolulu' ? { name: 'Honolulu' } : null),
    homesAt: rowsAt([honoluluRow]),
  })
  const plan = await planSearchWith(deps, parsed({ q: '6603 kapiolani boulevard, Honolulu, HI' }))
  assert.deepEqual(calls.homesAt, [[[{ state: 'HI', citySlug: 'honolulu', key: '6603-kapiolani-blvd' }]]])
  assert.deepEqual(plan.homes.map((row) => row.id), ['h1'])
})

test('whole address 12: a street with no house number, or a place that is unknown, asks for no typed key', async () => {
  const noNumber = fakes()
  await planSearchWith(noNumber.deps, parsed({ city: 'San Diego, CA', q: 'Kapiolani Boulevard' }))
  assert.equal(noNumber.calls.homesAt, undefined)
  const unknown = fakes({ cityRows: denver })
  const plan = await planSearchWith(unknown.deps, parsed({ q: '55 Main St, Nowhereville, CO' }))
  assert.equal(plan.place, null)
  assert.equal(unknown.calls.homesAt, undefined)
  const noPlace = fakes()
  await planSearchWith(noPlace.deps, parsed({ q: '12 nowhere road' }))
  assert.equal(noPlace.calls.homesAt, undefined)
})

test('whole address 13: the address store is down: the note is "unavailable", no file address is listed, and the homes with a row (by text and by typed key) are still listed', async () => {
  const byKey = home('k', { address_line: '12 Main Street', address_key: '12-main-st', city_slug: 'san-diego' })
  const { deps, calls } = fakes({
    searchAddresses: storeDown,
    findHomes: async () => [home('t', { city_slug: 'san-diego' })],
    homesAt: rowsAt([byKey]),
  })
  const plan = await planSearchWith(deps, parsed({ q: '12 main street, san diego, ca' }))
  assert.equal(plan.addressNote, 'unavailable')
  assert.deepEqual(plan.addresses, [])
  assert.deepEqual(plan.place, { state: 'CA', city: 'San Diego', citySlug: 'san-diego' })
  assert.deepEqual(plan.homes.map((row) => row.id), ['t', 'k'])
  assert.deepEqual(calls.homesAt, [[[{ state: 'CA', citySlug: 'san-diego', key: '12-main-st' }]]])
  assert.equal(plan.filters.q, '12 main street, san diego, ca')
})
