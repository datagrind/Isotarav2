import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatAddress,
  formatBaths,
  formatBeds,
  formatDate,
  formatHomeSummary,
  formatMoney,
  formatMonthYear,
  formatPrice,
  formatSqft,
  plural,
  todayIso,
} from '../../lib/listings/format.ts'

test('money shows cents only when there are any', () => {
  assert.equal(formatMoney(215000), '$2,150')
  assert.equal(formatMoney(215050), '$2,150.50')
  assert.equal(formatPrice(215000, 'rent'), '$2,150/mo')
  assert.equal(formatPrice(48900000, 'sale'), '$489,000')
})

test('beds, baths and area read naturally and skip unknowns', () => {
  assert.equal(formatBeds(0), 'Studio')
  assert.equal(formatBeds(1), '1 bed')
  assert.equal(formatBeds(3), '3 beds')
  assert.equal(formatBeds(null), null)
  assert.equal(formatBaths(1), '1 bath')
  assert.equal(formatBaths(2.5), '2.5 baths')
  assert.equal(formatSqft(1480), '1,480 sq ft')
  assert.equal(formatHomeSummary({ beds: 3, baths: 2, sqft: 1480 }), '3 beds · 2 baths · 1,480 sq ft')
  assert.equal(formatHomeSummary({ beds: null, baths: 2, sqft: null }), '2 baths')
  assert.equal(formatHomeSummary({}), '')
})

test('addresses include the unit when there is one', () => {
  const home = { address_line: '7421 Quillfeather Way', unit: null, city: 'Citrus Heights', state: 'CA', zip: '95610' }
  assert.equal(formatAddress(home), '7421 Quillfeather Way, Citrus Heights, CA 95610')
  assert.equal(formatAddress({ ...home, unit: 'Unit B' }), '7421 Quillfeather Way Unit B, Citrus Heights, CA 95610')
})

test('calendar dates do not shift; timestamps are shown in Pacific time', () => {
  assert.equal(formatDate('2026-12-17'), 'Dec 17, 2026')
  assert.equal(formatDate('2026-12-17T03:30:00Z'), 'Dec 16, 2026')
  assert.equal(formatMonthYear('2019-06-01'), 'June 2019')
  assert.equal(todayIso(new Date('2026-12-17T03:30:00Z')), '2026-12-16')
})

test('plural', () => {
  assert.equal(plural(1, 'listing'), '1 listing')
  assert.equal(plural(1234, 'home'), '1,234 homes')
  assert.equal(plural(0, 'match', 'matches'), '0 matches')
})

test('countyLabel: added homes hold the full name, imports get County appended', async () => {
  const { countyLabel } = await import('../../lib/listings/format.ts')
  assert.equal(countyLabel({ county: null, source: 'overture' }), null)
  assert.equal(countyLabel({ county: '', source: 'sample' }), null)
  assert.equal(countyLabel({ county: 'Sacramento County', source: 'overture' }), 'Sacramento County')
  assert.equal(countyLabel({ county: 'St. Louis city', source: 'user' }), 'St. Louis city')
  assert.equal(countyLabel({ county: 'District of Columbia', source: 'overture' }), 'District of Columbia')
  assert.equal(countyLabel({ county: 'Sacramento', source: 'sample' }), 'Sacramento County')
  assert.equal(countyLabel({ county: 'Sacramento County', source: 'sample' }), 'Sacramento County')
  assert.equal(countyLabel({ county: 'Acadia Parish', source: 'import' }), 'Acadia Parish')
  assert.equal(countyLabel({ county: 'Bristol Bay Borough', source: 'import' }), 'Bristol Bay Borough')
})
