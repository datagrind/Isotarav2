import assert from 'node:assert/strict'
import { test } from 'node:test'
import { affectedPaths, LANDING_PATTERNS } from '../../lib/listings/revalidate.ts'

const home = { state: 'CA', city_slug: 'citrus-heights', address_slug: '7421-quillfeather-way' }

test('affectedPaths lists the home, its city, the root, share links and both landing routes', () => {
  assert.deepEqual(affectedPaths(home, ['k3x9q2ab', 'm4n5p6qr']), [
    { path: '/' },
    { path: '/ca/citrus-heights' },
    { path: '/ca/citrus-heights/7421-quillfeather-way' },
    { path: '/l/k3x9q2ab' },
    { path: '/l/m4n5p6qr' },
    { path: LANDING_PATTERNS[0], type: 'page' },
    { path: LANDING_PATTERNS[1], type: 'page' },
  ])
})

test('without short ids there are no share paths; repeated ids are listed once', () => {
  assert.equal(affectedPaths(home).length, 5)
  assert.equal(affectedPaths(home, ['aaaaaaaa', 'aaaaaaaa']).filter((p) => p.path.startsWith('/l/')).length, 1)
})

test('landing patterns are route-file paths with dynamic segments and the (site) group', () => {
  assert.deepEqual(LANDING_PATTERNS, [
    '/(site)/[state]/[city]/rentals/[[...filters]]',
    '/(site)/[state]/[city]/homes-for-sale/[[...filters]]',
  ])
  for (const entry of affectedPaths(home)) {
    if (entry.path.includes('[')) assert.equal(entry.type, 'page')
    else assert.equal(entry.type, undefined)
  }
})
