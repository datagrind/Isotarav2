import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { PAGE_SIZE } from '../../lib/listings/config.ts'
import {
  countListings, countProperties, getActiveMarkets, getListingByShortId, getMarketByCity,
  getPropertyById, getPropertyByKey, getPropertyBySlug, getPropertyPageData, getPublicListingsForProperty,
  listProperties, listingFacets, searchListings, searchPropertiesByAddress, sitemapCounts, sitemapEntries,
} from '../../lib/listings/queries.ts'
import { Fixtures, anonClient, daysFromNow, rand, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const db = anonClient()
const fx = new Fixtures(service)

let owner: Awaited<ReturnType<Fixtures['user']>>
let market: Record<string, any>
let inactive: Record<string, any>
const homes: Record<string, Record<string, any>> = {}
const listings: Record<string, Record<string, any>> = {}
let city: { state: string; citySlug: string }

async function home(key: string, line: string, extra: Record<string, unknown> = {}) {
  const slug = line.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  homes[key] = await fx.property({
    zip: market.zip, state: 'ZZ', city: market.city, city_slug: market.city_slug,
    address_line: line, address_slug: slug, ...extra,
  })
}

async function list(key: string, homeKey: string, extra: Record<string, unknown>) {
  listings[key] = await fx.listing(homes[homeKey].id, owner.id, extra)
}

before(async () => {
  owner = await fx.user('owner')
  market = await fx.market()
  inactive = await fx.market(false)
  city = { state: 'ZZ', citySlug: market.city_slug }

  await home('p1', '101 Quillfeather Way', { beds: 1, baths: 1, sqft: 700 })
  await home('p2', '202 Quill_feather Lane', { beds: 2, baths: 1.5, sqft: 1000 })
  await home('p3', '303 Ridgewhistle Ct', { beds: 3, baths: 2, sqft: 1400 })
  await home('p4', '404 Ridgewhistle Ct', { beds: 4, baths: 3, sqft: 2100 })
  await home('p5', '505 100% Pinecone Dr', { beds: 0, baths: 1, sqft: 450 })
  await home('p6', '606 Samplewood Rd', { is_sample: true })
  await home('p7', '707 Pausedcrest Ln', { beds: 2, baths: 1 })

  await list('l1', 'p1', { kind: 'rent', price_cents: 145000, published_at: daysFromNow(-5), title: 'Rent 1450' })
  await list('l2', 'p2', { kind: 'rent', price_cents: 189500, published_at: daysFromNow(-4), title: 'Rent 1895' })
  await list('l3', 'p3', { kind: 'rent', price_cents: 240000, published_at: daysFromNow(-3), title: 'Rent 2400', baths: 2.5 })
  await list('l4', 'p4', { kind: 'sale', price_cents: 46500000, published_at: daysFromNow(-2), title: 'Sale 465000' })
  await list('l5', 'p5', { kind: 'sale', price_cents: 28900000, published_at: daysFromNow(-1), title: 'Sale 289000' })
  await list('l7', 'p7', { kind: 'rent', price_cents: 100000, status: 'paused', title: 'Paused' })
  await list('l8', 'p7', { kind: 'rent', price_cents: 100000, expires_at: daysFromNow(-2), title: 'Expired' })
  // A second, older listing on p3 so a home page shows two listings newest first.
  await list('l3b', 'p3', { kind: 'rent', price_cents: 250000, published_at: daysFromNow(-30), title: 'Older on p3' })

  await service.from('property_sales').insert([
    { property_id: homes.p1.id, sale_date: '2012-03-01', price_cents: 20000000, source: 'fixture' },
    { property_id: homes.p1.id, sale_date: '2020-08-15', price_cents: 41000000, source: 'fixture' },
    { property_id: homes.p1.id, sale_date: '2016-01-10', price_cents: null, source: 'fixture' },
  ])
  await service.from('listing_photos').insert([
    { listing_id: listings.l1.id, storage_path: `${owner.id}/${rand(8)}-two.png`, sort: 2, uploaded_by: owner.id },
    { listing_id: listings.l1.id, storage_path: `${owner.id}/${rand(8)}-one.png`, sort: 1, uploaded_by: owner.id },
  ])
  // Verified owner details with a photo on p6; pending details on p5 stay hidden.
  const claim = await service.from('owner_claims').insert({ property_id: homes.p6.id, user_id: owner.id }).select('id').single()
  await service.from('property_owner_details').insert({ claim_id: claim.data!.id, description: 'Fixture owner note', features: ['Deck'] })
  await service.from('listing_photos').insert({ claim_id: claim.data!.id, storage_path: `${owner.id}/${rand(8)}-claim.png`, uploaded_by: owner.id })
  await service.from('owner_claims').update({ status: 'verified' }).eq('id', claim.data!.id)
})

after(() => fx.cleanup())

describe('rls 07: markets and properties', () => {
  test('14. getActiveMarkets returns active markets only', async () => {
    const markets = await getActiveMarkets(db)
    assert.ok(markets.some((row) => row.zip === '95610'))
    assert.ok(markets.some((row) => row.zip === market.zip))
    assert.ok(!markets.some((row) => row.zip === inactive.zip))
    assert.ok(markets.every((row) => row.active === true))
    for (const key of ['zip', 'city', 'city_slug', 'state', 'county', 'active', 'created_at']) assert.ok(key in markets[0])
  })

  test('14. getMarketByCity accepts either case and ignores inactive markets', async () => {
    const lower = await getMarketByCity('zz', market.city_slug, db)
    const upper = await getMarketByCity('ZZ', market.city_slug, db)
    assert.equal(lower?.zip, market.zip)
    assert.deepEqual(lower, upper)
    assert.equal((await getMarketByCity('ca', 'citrus-heights', db))?.zip, '95610')
    assert.equal(await getMarketByCity('zz', inactive.city_slug, db), null)
    assert.equal(await getMarketByCity('zz', 'nowhere', db), null)
  })

  test('14. getPropertyBySlug and getPropertyById find a home; malformed or unknown ids give null', async () => {
    const p = homes.p1
    const bySlug = await getPropertyBySlug('zz', p.city_slug, p.address_slug, db)
    assert.equal(bySlug?.id, p.id)
    assert.equal(bySlug?.address_line, '101 Quillfeather Way')
    assert.equal(bySlug?.state, 'ZZ')
    assert.equal((await getPropertyBySlug('ZZ', p.city_slug, p.address_slug, db))?.id, p.id)
    assert.equal(await getPropertyBySlug('zz', p.city_slug, 'no-such-home', db), null)
    assert.equal((await getPropertyById(p.id, db))?.id, p.id)
    assert.equal(await getPropertyById('not-a-uuid', db), null)
    assert.equal(await getPropertyById('', db), null)
    assert.equal(await getPropertyById('00000000-0000-4000-8000-000000000000', db), null)
  })

  test('14. listProperties and countProperties order by address_slug and paginate', async () => {
    const all = await listProperties(city, { pageSize: 100 }, db)
    assert.equal(all.total, 7)
    assert.equal(all.page, 1)
    assert.equal(all.pageSize, 100)
    const slugs = all.rows.map((row) => row.address_slug)
    assert.deepEqual(slugs, [...slugs].sort())
    assert.equal(await countProperties(city, db), 7)
    const second = await listProperties(city, { page: 2, pageSize: 3 }, db)
    assert.equal(second.rows.length, 3)
    assert.deepEqual(second.rows.map((row) => row.id), all.rows.slice(3, 6).map((row) => row.id))
    const past = await listProperties(city, { page: 9, pageSize: 3 }, db)
    assert.deepEqual(past.rows, [])
    assert.equal(past.total, 7)
    assert.equal((await listProperties(city, undefined, db)).pageSize, PAGE_SIZE)
    assert.equal(await countProperties({ state: 'ZZ', citySlug: 'nowhere' }, db), 0)
  })

  test('14. searchPropertiesByAddress matches the start of the address, case-insensitively', async () => {
    const hits = await searchPropertiesByAddress('101 quill', { state: 'zz', citySlug: city.citySlug }, db)
    assert.deepEqual(hits.map((row) => row.id), [homes.p1.id])
    const ridge = await searchPropertiesByAddress('3', { state: 'ZZ', citySlug: city.citySlug }, db)
    assert.deepEqual(ridge.map((row) => row.id), [homes.p3.id])
    assert.deepEqual(await searchPropertiesByAddress('quill', { citySlug: city.citySlug }, db), [], 'prefix, not substring')
    assert.deepEqual(await searchPropertiesByAddress('', {}, db), [])
    const limited = await searchPropertiesByAddress('', { citySlug: city.citySlug }, db)
    assert.deepEqual(limited, [])
    const two = await searchPropertiesByAddress('2', { citySlug: city.citySlug, limit: 1 }, db)
    assert.equal(two.length, 1)
    // Wildcards in the text are literal: "5%" is not "5 followed by anything".
    assert.deepEqual(await searchPropertiesByAddress('5%', { citySlug: city.citySlug }, db), [])
    assert.deepEqual(await searchPropertiesByAddress('2_2', { citySlug: city.citySlug }, db), [])
    assert.deepEqual(await searchPropertiesByAddress('x),city_slug.neq.(', { citySlug: city.citySlug }, db), [])
    assert.ok(Array.isArray(await searchPropertiesByAddress('1, 2 (3)', {}, db)))
  })
})

describe('rls 07: listings', () => {
  test('14. getListingByShortId returns public listings with photos; hidden ones give null', async () => {
    const found = await getListingByShortId(listings.l1.short_id, db)
    assert.equal(found?.id, listings.l1.id)
    assert.equal(found?.address_line, '101 Quillfeather Way')
    assert.equal(found?.photos.length, 2)
    assert.deepEqual(found?.photos.map((photo) => photo.sort), [1, 2])
    assert.equal(found?.photo_count, 2)
    assert.match(found!.cover_path!, /-one\.png$/)
    assert.equal(Number(found?.beds), 1)
    assert.ok(!('posted_by' in found!))
    assert.equal(await getListingByShortId(listings.l7.short_id, db), null, 'paused')
    assert.equal(await getListingByShortId(listings.l8.short_id, db), null, 'expired')
    assert.equal(await getListingByShortId('zzzzzzzz', db), null)
  })

  test('14. getPublicListingsForProperty returns public listings newest first', async () => {
    const rows = await getPublicListingsForProperty(homes.p3.id, db)
    assert.deepEqual(rows.map((row) => row.title), ['Rent 2400', 'Older on p3'])
    assert.ok(rows.every((row) => Array.isArray(row.photos)))
    assert.deepEqual(await getPublicListingsForProperty(homes.p7.id, db), [])
    assert.deepEqual(await getPublicListingsForProperty('nope', db), [])
  })

  test('14. getPropertyPageData returns the property, indexable flag, sales, listings and owner details', async () => {
    const data = await getPropertyPageData('zz', city.citySlug, homes.p1.address_slug, db)
    assert.ok(data)
    assert.equal(data.property.id, homes.p1.id)
    assert.equal(data.indexable, true, 'a public-records home is indexable')
    assert.equal('market' in data, false)
    assert.deepEqual(data.sales.map((sale) => sale.sale_date), ['2020-08-15', '2016-01-10', '2012-03-01'])
    assert.equal(data.sales[1].price_cents, null)
    assert.equal(data.listings.length, 1)
    assert.deepEqual(data.listings[0].photos.map((photo) => photo.sort), [1, 2])
    assert.equal(data.ownerDetails, null)

    const withOwner = await getPropertyPageData('ZZ', city.citySlug, homes.p6.address_slug, db)
    assert.equal(withOwner?.ownerDetails?.description, 'Fixture owner note')
    assert.deepEqual(withOwner?.ownerDetails?.features, ['Deck'])
    assert.equal(withOwner?.ownerDetails?.photos.length, 1)
    assert.equal(withOwner?.property.is_sample, true)

    const paused = await getPropertyPageData('zz', city.citySlug, homes.p7.address_slug, db)
    assert.deepEqual(paused?.listings, [])
    assert.equal(await getPropertyPageData('zz', city.citySlug, 'no-such-home', db), null)
  })

  test('14. getPropertyByKey finds a home by address key; added homes are indexable only with a listing or a verified claim and stay out of the directory', async () => {
    const added = await fx.property({
      zip: market.zip, state: 'ZZ', city: market.city,
      address_line: `55 Lanetest ${rand(5)} Lane`, source: 'overture', source_ref: null, created_by: owner.id,
    })
    const addedCity = { state: 'ZZ', citySlug: added.city_slug as string }
    const byKey = await getPropertyByKey('zz', added.city_slug, added.address_key, db)
    assert.equal(byKey?.id, added.id)
    assert.equal(await getPropertyByKey('zz', added.city_slug, 'no-such-key', db), null)

    const page = () => getPropertyPageData('zz', added.city_slug, added.address_slug, db)
    assert.equal((await page())?.indexable, false, 'no listing, no verified claim')

    const { data: claim, error: claimError } = await service
      .from('owner_claims').insert({ property_id: added.id, user_id: owner.id }).select('*').single()
    assert.equal(claimError, null)
    assert.equal((await page())?.indexable, false, 'a pending claim does not count')
    const { error } = await service
      .from('owner_claims')
      .update({ status: 'verified', method: 'dev-auto', verified_at: new Date().toISOString() })
      .eq('id', claim!.id)
    assert.equal(error, null)
    assert.equal((await page())?.indexable, true, 'a verified claim counts')

    assert.equal(await countProperties(addedCity, db), 0, 'overture homes are not in the directory')
    assert.deepEqual((await listProperties(addedCity, undefined, db)).rows, [])
  })

  test('14. searchListings: kind, location, price, beds and baths filters', async () => {
    const titles = async (filters: Parameters<typeof searchListings>[0], page?: Parameters<typeof searchListings>[1]) =>
      (await searchListings({ state: 'ZZ', citySlug: city.citySlug, ...filters }, { sort: 'price_asc', ...page }, db)).rows.map((row) => row.title)

    assert.equal((await titles({})).length, 6)
    assert.deepEqual(await titles({ kind: 'rent' }), ['Rent 1450', 'Rent 1895', 'Rent 2400', 'Older on p3'])
    assert.deepEqual(await titles({ kind: 'sale' }), ['Sale 289000', 'Sale 465000'])
    assert.deepEqual(await titles({ state: 'zz', zip: market.zip, kind: 'sale' }), ['Sale 289000', 'Sale 465000'])
    assert.deepEqual(await titles({ zip: '00000' }), [])
    assert.deepEqual(await titles({ citySlug: 'nowhere' }), [])

    // Price bounds are inclusive.
    assert.deepEqual(await titles({ kind: 'rent', maxPriceCents: 189500 }), ['Rent 1450', 'Rent 1895'])
    assert.deepEqual(await titles({ kind: 'rent', minPriceCents: 189500 }), ['Rent 1895', 'Rent 2400', 'Older on p3'])
    assert.deepEqual(await titles({ kind: 'rent', minPriceCents: 189500, maxPriceCents: 240000 }), ['Rent 1895', 'Rent 2400'])
    assert.deepEqual(await titles({ kind: 'sale', maxPriceCents: 28899999 }), [])

    // Beds are the effective values: the listings inherit the home's beds.
    assert.deepEqual(await titles({ beds: 0 }), ['Sale 289000'], 'studio')
    assert.deepEqual(await titles({ beds: 1 }), ['Rent 1450'])
    assert.deepEqual(await titles({ beds: 3 }), ['Rent 2400', 'Older on p3'])
    assert.deepEqual(await titles({ minBeds: 3 }), ['Rent 2400', 'Older on p3', 'Sale 465000'])
    assert.deepEqual(await titles({ kind: 'rent', minBeds: 2, maxPriceCents: 200000 }), ['Rent 1895'])

    // Baths: the listing's own value wins over the home's (p3's listing says 2.5).
    assert.deepEqual(await titles({ minBaths: 3 }), ['Sale 465000'])
    assert.deepEqual(await titles({ minBaths: 2.5 }), ['Rent 2400', 'Sale 465000'])
    assert.deepEqual(await titles({ minBaths: 1.5 }), ['Rent 1895', 'Rent 2400', 'Older on p3', 'Sale 465000'])

    // Never the hidden ones.
    const all = await searchListings({ state: 'ZZ', citySlug: city.citySlug }, { pageSize: 100 }, db)
    assert.ok(!all.rows.some((row) => ['Paused', 'Expired'].includes(row.title)))
    assert.equal(all.total, 6)
  })

  test('14. searchListings: q matches the address, with user wildcards and filter syntax neutralised', async () => {
    const titles = async (q: string) =>
      (await searchListings({ state: 'ZZ', citySlug: city.citySlug, q }, { sort: 'price_asc' }, db)).rows.map((row) => row.title)

    assert.deepEqual(await titles('QUILLFEATHER'), ['Rent 1450'])
    assert.deepEqual(await titles('ridgewhistle ct'), ['Rent 2400', 'Older on p3', 'Sale 465000'])
    assert.deepEqual(await titles('  101  '), ['Rent 1450'], 'surrounding whitespace is ignored')
    // % and _ are literal characters, not wildcards.
    assert.deepEqual(await titles('%'), ['Sale 289000'], 'only the address that contains a literal percent sign')
    assert.deepEqual(await titles('100%'), ['Sale 289000'])
    assert.deepEqual(await titles('_'), ['Rent 1895'], 'only the address that contains a literal underscore')
    assert.deepEqual(await titles('quill_'), ['Rent 1895'])
    assert.deepEqual(await titles('qu%ll'), [])
    assert.deepEqual(await titles('\\'), [])
    // Commas, parentheses, quotes and * cannot reach the PostgREST filter.
    for (const nasty of ['a,kind.eq.rent', '),or=(kind.eq.sale', '"quoted"', '(1)', '*', 'x*y', '1,2,3', 'q.eq.1)&kind=eq.sale']) {
      const result = await searchListings({ state: 'ZZ', citySlug: city.citySlug, kind: 'rent', q: nasty }, undefined, db)
      assert.ok(result.rows.every((row) => row.kind === 'rent'), `kind filter must survive q=${nasty}`)
      assert.ok(result.rows.length <= 4)
    }
    assert.deepEqual(await titles('a,kind.eq.rent'), [])
    assert.equal(await countListings({ state: 'ZZ', citySlug: city.citySlug, q: '%' }, db), 1)
    // Text longer than the limit is cut, not rejected.
    assert.ok(Array.isArray(await titles('x'.repeat(500))))
  })

  test('14. searchListings: sorting and pagination', async () => {
    const base = { state: 'ZZ', citySlug: city.citySlug }
    const newest = await searchListings(base, undefined, db)
    assert.deepEqual(newest.rows.map((row) => row.title), ['Sale 289000', 'Sale 465000', 'Rent 2400', 'Rent 1895', 'Rent 1450', 'Older on p3'])
    assert.equal(newest.pageSize, PAGE_SIZE)
    assert.equal(newest.page, 1)
    assert.equal(newest.total, 6)
    const asc = await searchListings({ ...base, kind: 'rent' }, { sort: 'price_asc' }, db)
    assert.deepEqual(asc.rows.map((row) => row.price_cents), [145000, 189500, 240000, 250000])
    const desc = await searchListings({ ...base, kind: 'rent' }, { sort: 'price_desc' }, db)
    assert.deepEqual(desc.rows.map((row) => row.price_cents), [250000, 240000, 189500, 145000])

    const first = await searchListings(base, { page: 1, pageSize: 4 }, db)
    const second = await searchListings(base, { page: 2, pageSize: 4 }, db)
    assert.equal(first.rows.length, 4)
    assert.equal(second.rows.length, 2)
    assert.equal(first.total, 6)
    assert.equal(second.total, 6)
    assert.deepEqual([...first.rows, ...second.rows].map((row) => row.id), newest.rows.map((row) => row.id))
    const past = await searchListings(base, { page: 5, pageSize: 4 }, db)
    assert.deepEqual(past.rows, [])
    assert.equal(past.total, 6)
    assert.equal((await searchListings(base, { pageSize: 1000 }, db)).pageSize, 100)
    assert.equal((await searchListings(base, { pageSize: 0, page: -3 }, db)).page, 1)

    // Row shape: every PublicListing field, and nothing private.
    const row = newest.rows[0]
    for (const key of ['id', 'short_id', 'property_id', 'kind', 'price_cents', 'beds', 'baths', 'sqft', 'unit_label', 'title',
      'description', 'available_on', 'source', 'published_at', 'expires_at', 'updated_at', 'state', 'city', 'city_slug', 'zip',
      'address_line', 'unit', 'address_slug', 'property_type', 'year_built', 'is_sample', 'cover_path', 'photo_count']) {
      assert.ok(key in row, `PublicListing.${key}`)
    }
    assert.equal(Object.keys(row).length, 28)
    assert.equal(typeof row.price_cents, 'number')
  })

  test('14. countListings counts the same rows as searchListings', async () => {
    const base = { state: 'ZZ', citySlug: city.citySlug }
    assert.equal(await countListings(base, db), 6)
    assert.equal(await countListings({ ...base, kind: 'sale' }, db), 2)
    assert.equal(await countListings({ ...base, kind: 'rent', beds: 3, maxPriceCents: 240000 }, db), 1)
    assert.equal(await countListings({ ...base, zip: '00000' }, db), 0)
  })

  test('14. listingFacets returns kind, beds and price for every public listing of the city', async () => {
    const facets = await listingFacets(city, db)
    assert.equal(facets.length, 6)
    for (const facet of facets) assert.deepEqual(Object.keys(facet).sort(), ['beds', 'kind', 'price_cents'])
    assert.deepEqual(
      facets.map((facet) => `${facet.kind}:${facet.beds}:${facet.price_cents}`).sort(),
      ['rent:1:145000', 'rent:2:189500', 'rent:3:240000', 'rent:3:250000', 'sale:0:28900000', 'sale:4:46500000'].sort(),
    )
    assert.deepEqual(await listingFacets({ state: 'ZZ', citySlug: 'nowhere' }, db), [])
  })
})

describe('rls 07: sitemaps', () => {
  test('14. sitemapCounts and sitemapEntries split homes by listing and by sample flag', async () => {
    const withSample = await sitemapCounts({ includeSample: true }, db)
    const without = await sitemapCounts({ includeSample: false }, db)
    assert.ok(withSample.withoutListing >= without.withoutListing + 1, 'the sample home p6 is counted only when samples are included')
    assert.equal(withSample.withListing, without.withListing)
    assert.ok(without.withListing >= 5, 'p1 to p5 have public listings')
    assert.ok(without.withoutListing >= 1, 'p7 has only hidden listings')

    const entries = await sitemapEntries({ hasListing: true, includeSample: false, offset: 0, limit: without.withListing + 200 }, db)
    const mine = entries.filter((entry) => entry.city_slug === city.citySlug)
    assert.deepEqual(mine.map((entry) => entry.address_slug).sort(), [homes.p1, homes.p2, homes.p3, homes.p4, homes.p5].map((row) => row.address_slug).sort())
    for (const entry of entries.slice(0, 5)) {
      assert.deepEqual(Object.keys(entry).sort(), ['address_slug', 'city_slug', 'lastmod', 'state'])
      assert.ok(!Number.isNaN(Date.parse(entry.lastmod)))
    }
    const bare = await sitemapEntries({ hasListing: false, includeSample: true, offset: 0, limit: withSample.withoutListing + 200 }, db)
    const bareMine = bare.filter((entry) => entry.city_slug === city.citySlug).map((entry) => entry.address_slug).sort()
    assert.deepEqual(bareMine, [homes.p6, homes.p7].map((row) => row.address_slug).sort())
    const bareNoSample = await sitemapEntries({ hasListing: false, includeSample: false, offset: 0, limit: 100000 }, db)
    assert.ok(!bareNoSample.some((entry) => entry.address_slug === homes.p6.address_slug))

    // offset and limit
    const two = await sitemapEntries({ hasListing: true, includeSample: false, offset: 0, limit: 2 }, db)
    assert.equal(two.length, 2)
    const next = await sitemapEntries({ hasListing: true, includeSample: false, offset: 2, limit: 2 }, db)
    assert.ok(next.length <= 2)
    assert.ok(!next.some((entry) => two.some((other) => other.address_slug === entry.address_slug && other.city_slug === entry.city_slug)))
    assert.deepEqual(await sitemapEntries({ hasListing: true, includeSample: false, offset: 0, limit: 0 }, db), [])
    assert.deepEqual(await sitemapEntries({ hasListing: true, includeSample: false, offset: 10_000_000, limit: 5 }, db), [])
  })
})

// This test pages through rows by offset, so it needs a table nobody else writes to meanwhile:
// `npm run test:rls` runs the test files one at a time (--test-concurrency=1) for that reason.
describe('rls 07: more than 1000 rows (the Data API caps one response at 1000)', () => {
  test('14. facets, property lists and sitemap entries fetch every row across pages', async () => {
    const big = await fx.market()
    const bigCity = { state: 'ZZ', citySlug: big.city_slug }
    const rows = Array.from({ length: 1100 }, (_, i) => ({
      zip: big.zip, state: 'ZZ', city: big.city, city_slug: big.city_slug,
      address_line: `${i + 1} Bulkcrest Way`, address_slug: `${i + 1}-bulkcrest-way`,
      property_type: 'single_family', source: 'fixture', source_ref: `bulk-${big.zip}-${i}`, beds: i % 5,
    }))
    const ids: string[] = []
    for (let i = 0; i < rows.length; i += 400) {
      const { data, error } = await service.from('properties').insert(rows.slice(i, i + 400)).select('id')
      assert.equal(error, null)
      ids.push(...data!.map((row) => row.id))
    }
    fx.propertyIds.push(...ids)
    const withListing = ids.slice(0, 1050)
    for (let i = 0; i < withListing.length; i += 400) {
      const { error } = await service.from('listings').insert(
        withListing.slice(i, i + 400).map((id) => ({
          short_id: shortId(), property_id: id, kind: 'rent', price_cents: 100000 + i, title: 'Bulk', description: 'Bulk', posted_by: owner.id,
        })),
      )
      assert.equal(error, null)
    }

    // One raw request returns at most 1000 rows; the helper must go past it.
    const raw = await db.from('public_listings').select('id').eq('city_slug', big.city_slug)
    assert.equal(raw.data?.length, 1000)
    assert.equal((await listingFacets(bigCity, db)).length, 1050)

    assert.equal(await countProperties(bigCity, db), 1100)
    const page = await listProperties(bigCity, { page: 11, pageSize: 100 }, db)
    assert.equal(page.rows.length, 100)
    assert.equal(page.total, 1100)
    assert.equal((await listProperties(bigCity, { page: 12, pageSize: 100 }, db)).rows.length, 0)
    assert.equal((await searchListings({ state: 'ZZ', citySlug: big.city_slug }, { pageSize: 100 }, db)).total, 1050)

    const entries = await sitemapEntries({ hasListing: false, includeSample: false, offset: 0, limit: 1100 }, db)
    const keys = new Set(entries.map((entry) => `${entry.state}/${entry.city_slug}/${entry.address_slug}`))
    assert.equal(keys.size, entries.length, 'no duplicates across the 1000-row boundary')
    assert.ok(entries.length >= 50 && entries.length <= 1100)
    const withEntries = await sitemapEntries({ hasListing: true, includeSample: false, offset: 0, limit: 1100 }, db)
    assert.equal(new Set(withEntries.map((entry) => `${entry.state}/${entry.city_slug}/${entry.address_slug}`)).size, withEntries.length)
    assert.ok(withEntries.length > 1000, 'paged past the 1000-row cap')
  })
})

describe('rls 07: errors', () => {
  test('14. a failing query throws an Error that names the function', async () => {
    const broken = createClient('http://127.0.0.1:1', 'sb_publishable_unreachable', {
      db: { schema: 'listings', retry: false },
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async () => {
          throw new Error('network down')
        },
      },
    })
    await assert.rejects(() => getActiveMarkets(broken), /^Error: getActiveMarkets:/)
    await assert.rejects(() => getMarketByCity('ca', 'x', broken), /getMarketByCity:/)
    await assert.rejects(() => getPropertyBySlug('ca', 'x', 'y', broken), /getPropertyBySlug:/)
    await assert.rejects(() => getPropertyById('00000000-0000-4000-8000-000000000000', broken), /getPropertyById:/)
    await assert.rejects(() => getPropertyPageData('ca', 'x', 'y', broken), /getPropertyBySlug:|getPropertyPageData:/)
    await assert.rejects(() => getListingByShortId('abcdefgh', broken), /getListingByShortId:/)
    await assert.rejects(() => searchListings({}, undefined, broken), /searchListings:/)
    await assert.rejects(() => countListings({}, broken), /countListings:/)
    await assert.rejects(() => listingFacets(city, broken), /listingFacets:/)
    await assert.rejects(() => listProperties(city, undefined, broken), /listProperties:/)
    await assert.rejects(() => countProperties(city, broken), /countProperties:/)
    await assert.rejects(() => searchPropertiesByAddress('1', {}, broken), /searchPropertiesByAddress:/)
    await assert.rejects(() => sitemapCounts({ includeSample: true }, broken), /sitemapCounts:/)
    await assert.rejects(() => sitemapEntries({ hasListing: true, includeSample: true, offset: 0, limit: 5 }, broken), /sitemapEntries:/)
    await assert.rejects(() => getPublicListingsForProperty('00000000-0000-4000-8000-000000000000', broken), /getPublicListingsForProperty:/)
  })
})
