import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BED_BUCKETS, PRICE_BANDS } from '../../lib/listings/config.ts'
import {
  allLandingCombos,
  broaderCombos,
  combosForKind,
  comboFilters,
  comboForSearch,
  comboKey,
  countCombos,
  landingDescription,
  landingHeading,
  landingTitle,
  matchesCombo,
  parseLandingSegments,
  relatedCombos,
} from '../../lib/listings/landing.ts'
import type { LandingCombo } from '../../lib/listings/types.ts'
import { landingPath } from '../../lib/listings/urls.ts'

const market = { city: 'Citrus Heights', state: 'CA' }
const city = { state: 'CA', city_slug: 'citrus-heights' }
const bucket = (slug: string) => BED_BUCKETS.find((b) => b.slug === slug)!
const combo = (kind: 'rent' | 'sale', beds: string | null, maxPrice: number | null): LandingCombo => ({
  kind,
  beds: beds ? bucket(beds) : null,
  maxPrice,
})

test('72 combos, 36 per kind, unique by key and by path', () => {
  const all = allLandingCombos()
  assert.equal(all.length, 72)
  assert.equal(combosForKind('rent').length, 36)
  assert.equal(combosForKind('sale').length, 36)
  assert.equal(new Set(all.map(comboKey)).size, 72)
  assert.equal(new Set(all.map((c) => landingPath(city, c))).size, 72)
  assert.deepEqual(allLandingCombos().map(comboKey), all.map(comboKey))
})

test('comboKey is stable', () => {
  assert.equal(comboKey(combo('rent', '2-bedroom', 2000)), 'rent|2-bedroom|2000')
  assert.equal(comboKey(combo('sale', null, null)), 'sale|any|any')
})

test('parseLandingSegments round-trips every combo', () => {
  for (const c of allLandingCombos()) {
    const path = landingPath(city, c)
    const segments = path.split('/').slice(4)
    const parsed = parseLandingSegments(c.kind, segments)
    assert.ok(parsed, path)
    assert.equal(comboKey(parsed), comboKey(c))
  }
  assert.equal(comboKey(parseLandingSegments('rent', undefined)!), 'rent|any|any')
  assert.equal(comboKey(parseLandingSegments('sale', [])!), 'sale|any|any')
})

test('parseLandingSegments rejects everything else', () => {
  assert.equal(parseLandingSegments('rent', ['5-bedroom']), null)
  assert.equal(parseLandingSegments('rent', ['under-2000', '2-bedroom']), null)
  assert.equal(parseLandingSegments('rent', ['under-500000']), null)
  assert.equal(parseLandingSegments('sale', ['under-2000']), null)
  assert.equal(parseLandingSegments('rent', ['2-bedroom', 'under-2000', 'extra']), null)
  assert.equal(parseLandingSegments('rent', ['2-Bedroom']), null)
  assert.equal(parseLandingSegments('rent', ['Under-2000']), null)
  assert.equal(parseLandingSegments('rent', ['2-bedroom', '3-bedroom']), null)
  assert.equal(parseLandingSegments('rent', ['under-1500', 'under-2000']), null)
  assert.equal(parseLandingSegments('rent', ['under-02000']), null)
  assert.equal(parseLandingSegments('rent', ['']), null)
  assert.equal(parseLandingSegments('rent', ['under-']), null)
})

test('comboFilters', () => {
  assert.deepEqual(comboFilters(combo('rent', null, null), city), { kind: 'rent', state: 'CA', citySlug: 'citrus-heights' })
  assert.deepEqual(comboFilters(combo('rent', '2-bedroom', 2000), { state: 'ca', city_slug: 'citrus-heights' }), {
    kind: 'rent',
    state: 'CA',
    citySlug: 'citrus-heights',
    beds: 2,
    maxPriceCents: 200000,
  })
  assert.deepEqual(comboFilters(combo('sale', '4-bedroom', 500000), city), {
    kind: 'sale',
    state: 'CA',
    citySlug: 'citrus-heights',
    minBeds: 4,
    maxPriceCents: 50000000,
  })
  assert.equal(comboFilters(combo('rent', 'studio', null), city).beds, 0)
})

test('matchesCombo: inclusive prices, or-more bucket, unknown beds', () => {
  const rent2000 = combo('rent', '2-bedroom', 2000)
  assert.equal(matchesCombo({ kind: 'rent', beds: 2, price_cents: 200000 }, rent2000), true)
  assert.equal(matchesCombo({ kind: 'rent', beds: 2, price_cents: 200001 }, rent2000), false)
  assert.equal(matchesCombo({ kind: 'rent', beds: 3, price_cents: 100000 }, rent2000), false)
  assert.equal(matchesCombo({ kind: 'sale', beds: 2, price_cents: 100000 }, rent2000), false)
  const four = combo('sale', '4-bedroom', null)
  assert.equal(matchesCombo({ kind: 'sale', beds: 4, price_cents: 1 }, four), true)
  assert.equal(matchesCombo({ kind: 'sale', beds: 6, price_cents: 1 }, four), true)
  assert.equal(matchesCombo({ kind: 'sale', beds: 3, price_cents: 1 }, four), false)
  assert.equal(matchesCombo({ kind: 'rent', beds: 0, price_cents: 100000 }, combo('rent', 'studio', null)), true)
  assert.equal(matchesCombo({ kind: 'rent', beds: 1, price_cents: 100000 }, combo('rent', 'studio', null)), false)
  assert.equal(matchesCombo({ kind: 'rent', beds: null, price_cents: 100000 }, combo('rent', null, null)), true)
  assert.equal(matchesCombo({ kind: 'rent', beds: null, price_cents: 100000 }, combo('rent', null, 1500)), true)
  assert.equal(matchesCombo({ kind: 'rent', beds: null, price_cents: 100000 }, combo('rent', 'studio', null)), false)
  assert.equal(matchesCombo({ kind: 'rent', beds: null, price_cents: 100000 }, combo('rent', '4-bedroom', null)), false)
})

test('countCombos counts every page, zeros included', () => {
  const counts = countCombos([
    { kind: 'rent', beds: 2, price_cents: 195000 },
    { kind: 'rent', beds: 2, price_cents: 200000 },
    { kind: 'rent', beds: null, price_cents: 120000 },
    { kind: 'sale', beds: 5, price_cents: 45000000 },
  ])
  assert.equal(counts.size, 72)
  assert.equal(counts.get('rent|any|any'), 3)
  assert.equal(counts.get('rent|2-bedroom|any'), 2)
  assert.equal(counts.get('rent|2-bedroom|2000'), 2)
  assert.equal(counts.get('rent|2-bedroom|1500'), 0)
  assert.equal(counts.get('rent|any|1500'), 1)
  assert.equal(counts.get('rent|any|4000'), 3)
  assert.equal(counts.get('rent|1-bedroom|any'), 0)
  assert.equal(counts.get('sale|4-bedroom|500000'), 1)
  assert.equal(counts.get('sale|4-bedroom|400000'), 0)
  assert.equal(counts.get('sale|any|any'), 1)
  assert.equal(counts.get('sale|3-bedroom|any'), 0)
})

test('headings', () => {
  assert.equal(landingHeading(combo('rent', null, null), market), 'Rentals in Citrus Heights, CA')
  assert.equal(landingHeading(combo('sale', null, null), market), 'Homes for sale in Citrus Heights, CA')
  assert.equal(landingHeading(combo('rent', '2-bedroom', null), market), '2 bedroom rentals in Citrus Heights, CA')
  assert.equal(landingHeading(combo('rent', 'studio', null), market), 'Studio rentals in Citrus Heights, CA')
  assert.equal(landingHeading(combo('sale', '4-bedroom', null), market), '4+ bedroom homes for sale in Citrus Heights, CA')
  assert.equal(landingHeading(combo('rent', null, 2000), market), 'Rentals in Citrus Heights, CA under $2,000')
  assert.equal(landingHeading(combo('rent', '2-bedroom', 2000), market), '2 bedroom rentals in Citrus Heights, CA under $2,000')
  assert.equal(
    landingHeading(combo('sale', '3-bedroom', 500000), market),
    '3 bedroom homes for sale in Citrus Heights, CA under $500,000',
  )
  assert.equal(landingTitle(combo('rent', null, 2000), market), 'Rentals in Citrus Heights, CA under $2,000')
})

test('every heading is unique and descriptions read correctly for 0, 1 and many', () => {
  assert.equal(new Set(allLandingCombos().map((c) => landingHeading(c, market))).size, 72)
  const c = combo('rent', '2-bedroom', 2000)
  const none = landingDescription(c, market, 0)
  const one = landingDescription(c, market, 1)
  const many = landingDescription(c, market, 12)
  assert.match(none, /^No 2 bedroom rentals in Citrus Heights, CA under \$2,000 are listed right now\./)
  assert.match(one, /^Browse the 1 listing matching 2 bedroom rentals in Citrus Heights, CA under \$2,000\./)
  assert.match(many, /^Browse all 12 listings matching /)
  assert.doesNotMatch(none, /\d+ listings?/)
  assert.doesNotMatch(one, /1 listings/)
  assert.match(landingDescription(combo('sale', null, null), market, 3), /matching homes for sale in Citrus Heights, CA\./)
})

test('broaderCombos: nearest first, no duplicates, never itself', () => {
  assert.deepEqual(broaderCombos(combo('rent', '2-bedroom', 2000)).map(comboKey), [
    'rent|2-bedroom|any',
    'rent|any|2000',
    'rent|any|any',
  ])
  assert.deepEqual(broaderCombos(combo('rent', '2-bedroom', null)).map(comboKey), ['rent|any|any'])
  assert.deepEqual(broaderCombos(combo('rent', null, 2000)).map(comboKey), ['rent|any|any'])
  assert.deepEqual(broaderCombos(combo('rent', null, null)), [])
  for (const c of allLandingCombos()) {
    const keys = broaderCombos(c).map(comboKey)
    assert.equal(new Set(keys).size, keys.length)
    assert.ok(!keys.includes(comboKey(c)))
  }
})

test('relatedCombos: siblings by band and by beds', () => {
  const related = relatedCombos(combo('rent', '2-bedroom', 2000)).map(comboKey)
  assert.equal(related.length, PRICE_BANDS.rent.length - 1 + BED_BUCKETS.length - 1)
  assert.ok(related.includes('rent|2-bedroom|1500'))
  assert.ok(related.includes('rent|3-bedroom|2000'))
  assert.ok(!related.includes('rent|2-bedroom|2000'))
  assert.ok(related.every((key) => key.startsWith('rent|')))
  // From an "any" page, siblings are the bands and buckets of that axis.
  const root = relatedCombos(combo('sale', null, null)).map(comboKey)
  assert.equal(root.length, 10)
  assert.ok(root.includes('sale|any|300000') && root.includes('sale|studio|any'))
})

test('comboForSearch canonicalises exact landing filters only', () => {
  assert.equal(comboKey(comboForSearch({ kind: 'rent' })!), 'rent|any|any')
  assert.equal(comboKey(comboForSearch({ kind: 'rent', beds: 2, max: 2000 })!), 'rent|2-bedroom|2000')
  assert.equal(comboKey(comboForSearch({ kind: 'rent', beds: 0 })!), 'rent|studio|any')
  assert.equal(comboKey(comboForSearch({ kind: 'sale', minBeds: 4, max: 500000 })!), 'sale|4-bedroom|500000')
  assert.equal(comboForSearch({}), null)
  assert.equal(comboForSearch({ beds: 2 }), null)
  assert.equal(comboForSearch({ kind: 'rent', beds: 4 }), null)
  assert.equal(comboForSearch({ kind: 'rent', minBeds: 2 }), null)
  assert.equal(comboForSearch({ kind: 'rent', beds: 7 }), null)
  assert.equal(comboForSearch({ kind: 'rent', max: 1999 }), null)
  assert.equal(comboForSearch({ kind: 'rent', max: 500000 }), null)
  assert.equal(comboForSearch({ kind: 'rent', min: 1000 }), null)
  assert.equal(comboForSearch({ kind: 'rent', baths: 2 }), null)
  assert.equal(comboForSearch({ kind: 'rent', q: 'quill' }), null)
  assert.equal(comboForSearch({ kind: 'rent', beds: 2, minBeds: 2 }), null)
  assert.equal(comboKey(comboForSearch({ kind: 'rent', q: '  ' })!), 'rent|any|any')
})
