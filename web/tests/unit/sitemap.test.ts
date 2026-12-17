import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  chunkCount,
  chunkName,
  lastmodValue,
  parseSitemapName,
  sitemapIndexXml,
  urlsetXml,
  xmlEscape,
} from '../../lib/listings/sitemap.ts'

test('xmlEscape escapes the five XML characters and drops forbidden control characters', () => {
  assert.equal(xmlEscape(`a&b<c>d"e'f`), 'a&amp;b&lt;c&gt;d&quot;e&apos;f')
  assert.equal(xmlEscape('a\u0000b\u000Bc'), 'abc')
  assert.equal(xmlEscape('tab\tand\nnewline'), 'tab\tand\nnewline')
})

test('lastmodValue gives W3C datetimes and rejects junk', () => {
  assert.equal(lastmodValue('2026-12-17T03:04:05.678+00:00'), '2026-12-17T03:04:05Z')
  assert.equal(lastmodValue('2026-12-17 03:04:05.123456+00'), '2026-12-17T03:04:05Z')
  assert.equal(lastmodValue(new Date('2026-01-02T00:00:00Z')), '2026-01-02T00:00:00Z')
  assert.equal(lastmodValue('not a date'), undefined)
  assert.equal(lastmodValue(null), undefined)
  assert.equal(lastmodValue(''), undefined)
})

test('urlsetXml writes escaped urls with optional lastmod', () => {
  const xml = urlsetXml([
    { loc: 'https://example.test/a?x=1&y=2', lastmod: '2026-12-17T03:04:05.000Z' },
    { loc: 'https://example.test/b' },
  ])
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'))
  assert.ok(xml.includes('<url><loc>https://example.test/a?x=1&amp;y=2</loc><lastmod>2026-12-17T03:04:05Z</lastmod></url>'))
  assert.ok(xml.includes('<url><loc>https://example.test/b</loc></url>'))
  assert.ok(xml.endsWith('</urlset>\n'))
})

test('an unparseable lastmod is left out, not written', () => {
  assert.ok(urlsetXml([{ loc: 'https://example.test/', lastmod: 'nope' }]).includes('<url><loc>https://example.test/</loc></url>'))
})

test('sitemapIndexXml lists child sitemaps', () => {
  const xml = sitemapIndexXml([{ loc: 'https://example.test/sitemaps/static.xml' }])
  assert.ok(xml.includes('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'))
  assert.ok(xml.includes('<sitemap><loc>https://example.test/sitemaps/static.xml</loc></sitemap>'))
  assert.ok(sitemapIndexXml([]).includes('</sitemapindex>'))
})

test('chunkCount', () => {
  assert.equal(chunkCount(0, 45000), 0)
  assert.equal(chunkCount(-3, 45000), 0)
  assert.equal(chunkCount(1, 45000), 1)
  assert.equal(chunkCount(45000, 45000), 1)
  assert.equal(chunkCount(45001, 45000), 2)
  assert.equal(chunkCount(10, 0), 0)
})

test('parseSitemapName accepts only the four file kinds', () => {
  assert.deepEqual(parseSitemapName('static.xml'), { type: 'static' })
  assert.deepEqual(parseSitemapName('landing.xml'), { type: 'landing' })
  assert.deepEqual(parseSitemapName('listings-1.xml'), { type: 'listings', n: 1 })
  assert.deepEqual(parseSitemapName('properties-12.xml'), { type: 'properties', n: 12 })
  for (const bad of [
    'listings-0.xml',
    'listings-01.xml',
    'listings-.xml',
    'listings-1.XML',
    'listings-1',
    'listings-1.xml.gz',
    'properties--1.xml',
    'properties-1e3.xml',
    'Static.xml',
    'other.xml',
    '../static.xml',
    'listings-1234567.xml',
    '',
  ]) {
    assert.equal(parseSitemapName(bad), null, bad)
  }
})

test('chunkName round-trips through parseSitemapName', () => {
  assert.deepEqual(parseSitemapName(chunkName('listings', 3)), { type: 'listings', n: 3 })
  assert.deepEqual(parseSitemapName(chunkName('properties', 2)), { type: 'properties', n: 2 })
})
