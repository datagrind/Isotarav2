import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BED_BUCKETS } from '../../lib/listings/config.ts'
import {
  absoluteUrl,
  bedBucket,
  cityPath,
  coverPath,
  landingPath,
  photoUrl,
  propertyPath,
  isDecodablePath,
  safeNext,
  searchPath,
  sharePath,
  signInPath,
} from '../../lib/listings/urls.ts'

const city = { state: 'CA', city_slug: 'citrus-heights' }

test('city and property paths are lower case', () => {
  assert.equal(cityPath(city), '/ca/citrus-heights')
  assert.equal(propertyPath({ ...city, address_slug: '7421-quillfeather-way' }), '/ca/citrus-heights/7421-quillfeather-way')
})

test('landing paths cover kind, beds and price band', () => {
  const two = BED_BUCKETS[2]
  assert.equal(landingPath(city, { kind: 'rent', beds: null, maxPrice: null }), '/ca/citrus-heights/rentals')
  assert.equal(landingPath(city, { kind: 'rent', beds: two, maxPrice: null }), '/ca/citrus-heights/rentals/2-bedroom')
  assert.equal(landingPath(city, { kind: 'rent', beds: null, maxPrice: 2000 }), '/ca/citrus-heights/rentals/under-2000')
  assert.equal(
    landingPath(city, { kind: 'sale', beds: two, maxPrice: 500000 }),
    '/ca/citrus-heights/homes-for-sale/2-bedroom/under-500000',
  )
  assert.equal(bedBucket('4-bedroom')?.orMore, true)
  assert.equal(bedBucket('5-bedroom'), null)
})

test('search path drops empty values and page 1', () => {
  assert.equal(searchPath(), '/search')
  assert.equal(searchPath({ kind: 'rent', city: 'citrus-heights', max: 2000, page: 1 }), '/search?kind=rent&city=citrus-heights&max=2000')
  assert.equal(searchPath({ q: 'quill way', page: 2 }), '/search?q=quill+way&page=2')
  assert.equal(searchPath({ beds: 0 }), '/search?beds=0')
})

test('absolute URLs use the configured origin without a trailing slash', () => {
  const before = process.env.NEXT_PUBLIC_SITE_URL
  process.env.NEXT_PUBLIC_SITE_URL = 'https://example.test/'
  try {
    assert.equal(absoluteUrl('/'), 'https://example.test')
    assert.equal(absoluteUrl('/l/abc12345'), 'https://example.test/l/abc12345')
    assert.equal(absoluteUrl(sharePath('abc12345')), 'https://example.test/l/abc12345')
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = before
  }
})

test('photo URLs point at the public storage endpoint', () => {
  const before = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321/'
  try {
    assert.equal(
      photoUrl('user-1/photo 1.webp'),
      'http://127.0.0.1:54321/storage/v1/object/public/listing-photos/user-1/photo%201.webp',
    )
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = before
  }
})

test('cover illustration is stable per id and within range', () => {
  const id = '3f0c1f52-7a0e-4a52-9a43-0b6c7a0f6c11'
  assert.equal(coverPath(id), coverPath(id))
  assert.match(coverPath(id), /^\/home[0-5]\.webp$/)
})

test('post-sign-in destinations must be same-site paths', () => {
  assert.equal(safeNext('/claim/abc'), '/claim/abc')
  assert.equal(safeNext('https://evil.test/'), '/account')
  assert.equal(safeNext('//evil.test'), '/account')
  assert.equal(safeNext('/\\evil.test'), '/account')
  // Browsers strip tabs and newlines from URLs, which would turn these into "//evil.test".
  assert.equal(safeNext('/\t/evil.test'), '/account')
  assert.equal(safeNext('/\n/evil.test'), '/account')
  assert.equal(safeNext('/\r/evil.test'), '/account')
  assert.equal(safeNext('/ /evil.test'), '/account')
  assert.equal(safeNext('/account/listings?notice=renewed'), '/account/listings?notice=renewed')
  assert.equal(safeNext(null), '/account')
  assert.equal(signInPath('/claim/abc'), '/sign-in?next=%2Fclaim%2Fabc')
  assert.equal(signInPath(), '/sign-in')
})

test('isDecodablePath refuses truncated and non-UTF-8 percent sequences only', () => {
  for (const path of ['/', '/ca/citrus-heights/7421-quillfeather-way', '/l/abc%20def', '/x/caf%C3%A9', '/100%25']) {
    assert.equal(isDecodablePath(path), true, path)
  }
  for (const path of ['/l/%E0%A4%A', '/l/%', '/l/%zz', '/l/%E0%A4', '/l/%FF']) {
    assert.equal(isDecodablePath(path), false, path)
  }
})

test('claimAtPath and newListingAtPath name an address that has no home row', async () => {
  const { claimAtPath, newListingAtPath } = await import('../../lib/listings/urls.ts')
  const ref = { state: 'CA', city_slug: 'san-diego', address_slug: '123-main-st' }
  assert.equal(claimAtPath(ref), '/claim/at/ca/san-diego/123-main-st')
  assert.equal(newListingAtPath(ref), '/account/listings/new?at=ca/san-diego/123-main-st')
})

test('claimNewPath is the typed-address claim form, with optional prefills', async () => {
  const { claimNewPath } = await import('../../lib/listings/urls.ts')
  assert.equal(claimNewPath(), '/claim/new')
  assert.equal(claimNewPath({ zip: '96815' }), '/claim/new?zip=96815')
  assert.equal(claimNewPath({ address: '1 Test St' }), '/claim/new?address=1+Test+St')
  assert.equal(claimNewPath({ address: '1 Test St', zip: '96815' }), '/claim/new?zip=96815&address=1+Test+St')
  assert.equal(claimNewPath({ zip: '', address: undefined }), '/claim/new')
})
