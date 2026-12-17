// The structured-data checker must pass the site's own output shapes and name each fault.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkJsonLd } from '../e2e/lib/jsonld.mjs'

const options = { siteUrl: 'https://example.test', imageOrigins: ['https://db.example.test'] }
const fixture = (name: string): object[] => JSON.parse(readFileSync(new URL(`../fixtures/jsonld/${name}.json`, import.meta.url), 'utf8'))
const failures = (name: string, extra = {}) =>
  checkJsonLd(fixture(name), { ...options, ...extra }).filter((result) => !result.ok)
const codes = (name: string, extra = {}) => failures(name, extra).map((result) => result.code)

test('a listed home passes, with the types a listed home must have', () => {
  assert.deepEqual(failures('good-listed', { requireTypes: ['RealEstateListing', 'Offer', 'PostalAddress', 'BreadcrumbList'] }), [])
})

test('an unlisted home passes and has no listing or offer', () => {
  assert.deepEqual(failures('good-unlisted', { forbidTypes: ['RealEstateListing', 'Offer'] }), [])
})

test('a listing on a page that must not have one is reported', () => {
  assert.deepEqual(codes('good-listed', { forbidTypes: ['RealEstateListing', 'Offer'] }), ['no-type:RealEstateListing', 'no-type:Offer'])
})

test('a required type that is missing is reported', () => {
  assert.deepEqual(codes('good-unlisted', { requireTypes: ['RealEstateListing'] }), ['has-type:RealEstateListing'])
})

test('a relative URL is reported with its path', () => {
  const found = failures('relative-url')
  assert.deepEqual(found.map((result) => result.code), ['absolute-urls'])
  assert.match(found[0].detail, /itemListElement\[1\]\.item is not absolute: "\/ca\/citrus-heights"/)
})

test('a URL on another origin is reported', () => {
  assert.deepEqual(codes('foreign-origin'), ['absolute-urls'])
})

test('empty strings and empty arrays are reported', () => {
  const found = failures('empty-value')
  assert.deepEqual(found.map((result) => result.code), ['no-empty-values'])
  assert.match(found[0].detail, /yearBuilt/)
  assert.match(found[0].detail, /image/)
})

test('a type outside the allowed set is reported', () => {
  assert.ok(codes('disallowed-type').includes('type-allowed'))
})

test('a missing required property is named', () => {
  const found = failures('missing-required')
  assert.deepEqual(found.map((result) => result.code), ['required-properties'])
  assert.match(found[0].detail, /PostalAddress\.postalCode/)
  assert.match(failures('missing-offer-currency')[0].detail, /Offer\.priceCurrency/)
})

test('a telephone property is reported', () => {
  assert.deepEqual(codes('telephone'), ['no-contact-details'])
})

test('invalid JSON, a wrong context and no blocks are reported', () => {
  const bad = checkJsonLd(['{not json'], options).filter((result) => !result.ok).map((result) => result.code)
  assert.ok(bad.includes('parse'))
  const wrong = checkJsonLd([{ '@context': 'http://example.test', '@type': 'WebSite', name: 'x', url: 'https://example.test' }], options)
  assert.deepEqual(wrong.filter((result) => !result.ok).map((result) => result.code), ['context'])
  assert.deepEqual(checkJsonLd([], options).filter((result) => !result.ok).map((result) => result.code), ['present'])
})
