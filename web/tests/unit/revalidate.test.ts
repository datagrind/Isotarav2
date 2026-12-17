import assert from 'node:assert/strict'
import { test } from 'node:test'
import { affectedPaths, LANDING_PATTERNS, SECOND_PASS_MS, SITEMAP_PATHS } from '../../lib/listings/revalidate.ts'

const home = { state: 'CA', city_slug: 'citrus-heights', address_slug: '7421-quillfeather-way' }

test('affectedPaths lists the home, its city, the root, share links, both landing routes and the sitemaps', () => {
  assert.deepEqual(affectedPaths(home, ['k3x9q2ab', 'm4n5p6qr']), [
    { path: '/' },
    { path: '/ca/citrus-heights' },
    { path: '/ca/citrus-heights/7421-quillfeather-way' },
    { path: '/l/k3x9q2ab' },
    { path: '/l/m4n5p6qr' },
    { path: LANDING_PATTERNS[0], type: 'page' },
    { path: LANDING_PATTERNS[1], type: 'page' },
    { path: '/sitemap.xml' },
    { path: '/sitemaps', type: 'layout' },
  ])
})

test('without short ids there are no share paths; repeated ids are listed once', () => {
  assert.equal(affectedPaths(home).length, 5 + SITEMAP_PATHS.length)
  assert.equal(affectedPaths(home, ['aaaaaaaa', 'aaaaaaaa']).filter((p) => p.path.startsWith('/l/')).length, 1)
})

test('landing patterns are route-file paths with dynamic segments and the (site) group', () => {
  assert.deepEqual(LANDING_PATTERNS, [
    '/(site)/[state]/[city]/rentals/[[...filters]]',
    '/(site)/[state]/[city]/homes-for-sale/[[...filters]]',
  ])
  for (const entry of affectedPaths(home)) {
    if (entry.path.includes('[')) assert.equal(entry.type, 'page')
    else if (entry.path === '/sitemaps') assert.equal(entry.type, 'layout')
    else assert.equal(entry.type, undefined)
  }
})

test('the second refresh pass waits long enough for a page render to finish, and not for long', () => {
  assert.ok(SECOND_PASS_MS >= 2000 && SECOND_PASS_MS <= 10000)
})
