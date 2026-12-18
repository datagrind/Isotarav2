// The sitemap and robots checkers: structure rules and the real XSD run (xmllint).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkRobotsTxt } from '../e2e/lib/robots.mjs'
import { checkSitemapXml, xsdValidate } from '../e2e/lib/sitemap.mjs'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/sitemaps/${name}.xml`, import.meta.url), 'utf8')
const origin = { origin: 'https://example.test' }
const failed = (xml: string, kind: 'index' | 'urlset') =>
  checkSitemapXml(xml, kind, origin).filter((result) => !result.ok).map((result) => result.code)

test('xmllint is installed (the XSD checks need it)', () => {
  assert.equal(spawnSync('xmllint', ['--version']).status, 0)
})

test('good sitemaps pass the structure rules and the XSD', () => {
  assert.deepEqual(failed(fixture('good-urlset'), 'urlset'), [])
  assert.deepEqual(failed(fixture('good-index'), 'index'), [])
  assert.equal(xsdValidate(fixture('good-urlset'), 'urlset').ok, true)
  assert.equal(xsdValidate(fixture('good-index'), 'index').ok, true)
})

test('a relative <loc> is reported', () => {
  assert.deepEqual(failed(fixture('relative-loc'), 'urlset'), ['loc-absolute', 'loc-origin'])
})

test('a duplicate <loc> is reported', () => {
  assert.deepEqual(failed(fixture('duplicate-loc'), 'urlset'), ['loc-unique'])
})

test('a <loc> on another origin is reported', () => {
  assert.deepEqual(checkSitemapXml(fixture('good-urlset'), 'urlset', { origin: 'https://other.test' }).filter((result) => !result.ok).map((result) => result.code), ['loc-origin'])
})

test('an index that lists a page instead of a sitemap file is reported', () => {
  assert.deepEqual(failed(fixture('index-with-page'), 'index'), ['index-children'])
})

test('a sitemap that is invalid against the XSD is rejected by xmllint', () => {
  const bad = xsdValidate(fixture('invalid-schema'), 'urlset')
  assert.equal(bad.ok, false)
  assert.match(bad.output, /changefreq/)
  const missing = xsdValidate(fixture('missing-loc'), 'urlset')
  assert.equal(missing.ok, false)
  assert.match(missing.output, /loc/)
  assert.equal(xsdValidate(fixture('good-urlset'), 'index').ok, false, 'a urlset is not a sitemap index')
})

test('robots.txt: a good file passes, and each broken rule is named', () => {
  const good = 'User-Agent: *\nAllow: /\nDisallow: /account\nDisallow: /claim\nDisallow: /sign-in\nDisallow: /sign-up\nDisallow: /auth\nDisallow: /search\nDisallow: /api\nDisallow: /styleguide\n\nSitemap: https://example.test/sitemap.xml\n'
  const options = { siteUrl: 'https://example.test' }
  const codes = (text: string) => checkRobotsTxt(text, options).filter((result) => !result.ok).map((result) => result.code)
  assert.deepEqual(codes(good), [])
  assert.deepEqual(codes(good.replace('Disallow: /search\n', '')), ['blocks:/search'])
  assert.deepEqual(codes(good.replace('Disallow: /api\n', '')), ['blocks:/api/addresses'])
  assert.deepEqual(codes(good.replace('Sitemap: https://example.test/sitemap.xml', 'Sitemap: /sitemap.xml')), ['sitemap-line'])
  assert.deepEqual(codes(good + 'Disallow: /l/\n'), ['allows:/l/seedr001'])
  assert.deepEqual(codes(good.replace('Allow: /', 'Disallow: /')), ['allow-root', 'allows:/l/seedr001', 'allows:/ca/citrus-heights', 'allows:/ca/citrus-heights/rentals', 'allows:/post', 'allows:/data-sources', 'allows:/sitemap.xml', 'allows:/sitemaps/static.xml'])
})
