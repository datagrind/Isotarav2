import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexableCountOf, mergeCity, selectBrowseCities } from '../../lib/listings/cities.ts'
import type { PublicCity } from '../../lib/listings/types.ts'

function row(over: Partial<PublicCity> & { city_slug: string }): PublicCity {
  return {
    state: 'CA',
    city: over.city_slug,
    home_count: 1,
    indexable_count: 0,
    sample_indexable_count: 0,
    listing_count: 0,
    lastmod: '2026-12-01T00:00:00Z',
    ...over,
  }
}

test('indexableCount adds sample homes only when samples are indexed', () => {
  const r = row({ city_slug: 'a', indexable_count: 3, sample_indexable_count: 4 })
  assert.equal(indexableCountOf(r, false), 3)
  assert.equal(indexableCountOf(r, true), 7)
})

test('mergeCity: nothing known is null', () => {
  assert.equal(mergeCity('CA', 'nowhere', null, null, false), null)
})

test('mergeCity: a row and file info are merged, the file name wins', () => {
  const r = row({ city_slug: 'san-diego', city: 'SAN DIEGO', home_count: 5, indexable_count: 2, listing_count: 1 })
  const city = mergeCity('ca', 'san-diego', r, { name: 'San Diego', addresses: 700000 }, false)
  assert.deepEqual(city, {
    state: 'CA',
    city: 'San Diego',
    city_slug: 'san-diego',
    homeCount: 5,
    indexableCount: 2,
    listingCount: 1,
    addressCount: 700000,
    lastmod: '2026-12-01T00:00:00Z',
  })
})

test('mergeCity: only a row keeps its name and has no address count', () => {
  const city = mergeCity('CA', 'x', row({ city_slug: 'x', city: 'Xville' }), null, false)
  assert.equal(city?.city, 'Xville')
  assert.equal(city?.addressCount, null)
})

test('mergeCity: only the files have the city', () => {
  const city = mergeCity('CA', 'x', null, { name: 'Xville', addresses: 12 }, true)
  assert.deepEqual(city, {
    state: 'CA', city: 'Xville', city_slug: 'x', homeCount: 0, indexableCount: 0, listingCount: 0, addressCount: 12, lastmod: null,
  })
})

test('selectBrowseCities: most listings first, then by name, cut to the limit', () => {
  const rows = [
    row({ city_slug: 'b', city: 'Beta', listing_count: 2 }),
    row({ city_slug: 'a', city: 'Alpha', listing_count: 2 }),
    row({ city_slug: 'c', city: 'Gamma', listing_count: 9 }),
    row({ city_slug: 'd', city: 'Delta', listing_count: 1 }),
    row({ city_slug: 'e', city: 'Epsilon', listing_count: 0 }),
  ]
  assert.deepEqual(selectBrowseCities(rows, [], 10, false).map((c) => c.city), ['Gamma', 'Alpha', 'Beta', 'Delta'])
  assert.deepEqual(selectBrowseCities(rows, [], 2, false).map((c) => c.city), ['Gamma', 'Alpha'])
  assert.deepEqual(selectBrowseCities(rows, [], 0, false), [])
})

test('selectBrowseCities: markets follow, once per city, by name, skipping cities already listed', () => {
  const rows = [row({ city_slug: 'a', city: 'Alpha', listing_count: 3 }), row({ city_slug: 'z', city: 'Zed', listing_count: 1 })]
  const markets = [
    { state: 'CA', city: 'Zed', city_slug: 'z' },
    { state: 'CA', city: 'Mid', city_slug: 'mid' },
    { state: 'CA', city: 'Mid', city_slug: 'mid' },
    { state: 'CA', city: 'Abel', city_slug: 'abel' },
  ]
  const out = selectBrowseCities(rows, markets, 5, false)
  assert.deepEqual(out.map((c) => c.city_slug), ['a', 'z', 'abel', 'mid'])
  // A market that the limit cut off is added after the cut list.
  assert.deepEqual(selectBrowseCities(rows, markets, 1, false).map((c) => c.city_slug), ['a', 'abel', 'mid', 'z'])
})
