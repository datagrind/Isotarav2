// The page checker must pass a good page and name the exact fault on each broken fixture.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canonicalLinks, h1Texts, jsonLdScripts, metaValues, visibleText } from '../e2e/lib/html.mjs'
import { checkPageHtml } from '../e2e/lib/page.mjs'

const ORIGIN = 'https://example.test'
const PATH = '/ca/citrus-heights/7421-quillfeather-way'
const fixture = (name: string) => readFileSync(new URL(`../fixtures/pages/${name}.html`, import.meta.url), 'utf8')

const expected = {
  h1: '7421 Quillfeather Way',
  canonical: ORIGIN + PATH,
  noindex: false,
  verificationToken: 'verify-token-123',
  contains: ['Sunny one bedroom near the park', '$1,450/mo'],
}

function failed(html: string, options = expected) {
  return checkPageHtml(html, options).filter((result) => !result.ok).map((result) => result.code)
}

test('a good page passes every check', () => {
  const results = checkPageHtml(fixture('good'), expected)
  assert.ok(results.length > 15)
  assert.deepEqual(results.filter((result) => !result.ok), [])
})

test('a noindex page is accepted when noindex is expected, and refused when it is not', () => {
  assert.deepEqual(failed(fixture('good-noindex'), { ...expected, noindex: true }), [])
  assert.deepEqual(failed(fixture('good-noindex')), ['noindex-absent'])
})

test('a page without a canonical fails on the canonical', () => {
  const codes = failed(fixture('no-canonical'))
  assert.ok(codes.includes('canonical-present'))
  assert.ok(codes.includes('canonical-value'))
})

test('a relative canonical fails as not absolute and not equal', () => {
  const codes = failed(fixture('relative-canonical'))
  assert.ok(codes.includes('canonical-absolute'))
  assert.ok(codes.includes('canonical-value'))
})

test('the wrong og:url is named', () => {
  assert.deepEqual(failed(fixture('wrong-og-url')), ['og-url-value'])
})

test('two h1 elements fail the heading count', () => {
  assert.deepEqual(failed(fixture('two-h1')), ['h1-count'])
})

test('a page that should be noindex but is not fails on noindex', () => {
  assert.deepEqual(failed(fixture('missing-noindex'), { ...expected, noindex: true }), ['noindex-present'])
})

test('a contact email or phone number in the HTML fails the leak check', () => {
  const options = { ...expected, notContains: ['owner@example.test', '555-0100'] }
  assert.deepEqual(failed(fixture('good'), options), [])
  assert.deepEqual(failed(fixture('contact-email'), options), ['absent:owner@example.test', 'absent:555-0100'])
})

test('missing content and a wrong verification token are reported', () => {
  const codes = failed(fixture('good'), { ...expected, contains: ['A sentence that is not there'], verificationToken: 'other' })
  assert.deepEqual(codes, ['verification-tag', 'contains:A sentence that is not there'])
})

test('the HTML readers decode and ignore what they should', () => {
  const html = '<head><meta property="og:title" content="A &amp; B"/><link rel="canonical" href="/x"/></head><body><h1>Hi <b>there</b></h1><!-- c --><script>var a = "<h1>no</h1>"</script><script type="application/ld+json">{"a":1}</script></body>'
  assert.deepEqual(metaValues(html, 'og:title'), ['A & B'])
  assert.deepEqual(canonicalLinks(html), ['/x'])
  assert.deepEqual(h1Texts(html), ['Hi there'])
  assert.deepEqual(jsonLdScripts(html), ['{"a":1}'])
  assert.equal(visibleText(html), 'Hi there')
})
