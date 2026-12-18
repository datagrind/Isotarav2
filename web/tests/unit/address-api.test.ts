import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AddressHit } from '../../lib/listings/addresses/index.ts'
import { addressLimiter, answerHeaders, MAX_SUGGESTIONS, readSuggestQuery, shapeHits, shapeZip } from '../../lib/listings/address-api.ts'

const read = (query: string) => readSuggestQuery(new URLSearchParams(query))

test('q must start with a digit and have 3 to 100 characters', () => {
  assert.equal(read('zip=95610'), null)
  assert.equal(read('q=75&zip=95610'), null)
  assert.equal(read('q=abc&zip=95610'), null)
  assert.equal(read(`q=7${'a'.repeat(100)}&zip=95610`), null)
  assert.deepEqual(read('q=%20%207501%20%20sunr%20&zip=95610'), { q: '7501 sunr', place: { zip: '95610' } })
})

test('the place is a ZIP, a state with a city slug, or free text of at most 60 characters', () => {
  assert.deepEqual(read('q=7501&zip=95610'), { q: '7501', place: { zip: '95610' } })
  assert.deepEqual(read('q=7501&state=ca&city=citrus-heights'), { q: '7501', place: { state: 'CA', citySlug: 'citrus-heights' } })
  assert.deepEqual(read('q=7501&place=Citrus%20Heights,%20CA'), { q: '7501', place: { text: 'Citrus Heights, CA' } })
  assert.equal(read('q=7501'), null)
  assert.equal(read('q=7501&zip=9561'), null)
  assert.equal(read('q=7501&state=zz&city=citrus-heights'), null)
  assert.equal(read('q=7501&state=ca&city=Citrus%20Heights'), null)
  assert.equal(read('q=7501&state=ca'), null)
  assert.equal(read(`q=7501&place=${'x'.repeat(61)}`), null)
  assert.deepEqual(read(`q=7501&place=${'x'.repeat(60)}`)?.place, { text: 'x'.repeat(60) })
})

test('the first usable place wins: zip, then state and city, then place', () => {
  assert.deepEqual(read('q=7501&zip=95610&state=ca&city=x&place=y')?.place, { zip: '95610' })
  assert.deepEqual(read('q=7501&zip=nope&state=ca&city=x&place=y')?.place, { state: 'CA', citySlug: 'x' })
  assert.deepEqual(read('q=7501&zip=nope&place=y')?.place, { text: 'y' })
})

const hit = (n: number): AddressHit =>
  ({
    state: 'CA',
    citySlug: 'citrus-heights',
    city: 'Citrus Heights',
    countyFips: '06067',
    county: 'Sacramento County',
    key: `k${n}`,
    number: String(n),
    street: 'Sunrise Blvd',
    addressLine: `${n} Sunrise Blvd`,
    addressSlug: `${n}-sunrise-blvd`,
    zip: '95610',
    lat: 38.7,
    lon: -121.3,
    units: 1,
    tractGeoid: '06067008000',
    src: 'secret',
  }) as AddressHit

test('the answer holds the address only, at most 8', () => {
  const shaped = shapeHits(Array.from({ length: 12 }, (_, index) => hit(7500 + index)))
  assert.equal(shaped.length, MAX_SUGGESTIONS)
  assert.deepEqual(shaped[0], { line: '7500 Sunrise Blvd', city: 'Citrus Heights', state: 'CA', zip: '95610', path: '/ca/citrus-heights/7500-sunrise-blvd' })
  assert.deepEqual(Object.keys(shaped[0]).sort(), ['city', 'line', 'path', 'state', 'zip'])
})

test('the ZIP answer holds the ZIP, the state and the cities only', () => {
  const answer = shapeZip({ zip: '96815', state: 'HI', cities: [{ slug: 'honolulu', name: 'Honolulu' }], ...({ county: 'Honolulu County' } as object) } as never)
  assert.deepEqual(answer, { zip: '96815', state: 'HI', cities: [{ slug: 'honolulu', name: 'Honolulu' }] })
})

test('a 200 may be kept for five minutes by the visitor, anything else is not kept; none is indexed', () => {
  assert.deepEqual(answerHeaders(200), { 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' })
  assert.equal(answerHeaders(503)['Cache-Control'], 'no-store')
  assert.deepEqual(answerHeaders(429, 42), { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Retry-After': '42' })
})

test('the limiter lets a visitor make 120 requests a minute and counts visitors apart', () => {
  const visitor = `test-${Math.random()}`
  for (let index = 0; index < 120; index += 1) assert.equal(addressLimiter.check(visitor).ok, true)
  const refused = addressLimiter.check(visitor)
  assert.equal(refused.ok, false)
  assert.ok(refused.retryAfterSeconds >= 1 && refused.retryAfterSeconds <= 60)
  assert.equal(addressLimiter.check(`other-${Math.random()}`).ok, true)
})
