import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addressSlug,
  citySlug,
  isShortId,
  isUuid,
  newShortId,
  slugify,
  uniqueSlug,
} from '../../lib/listings/slug.ts'

test('slugify follows the rule shared with the SQL function', () => {
  assert.equal(slugify('7421 Quillfeather Way'), '7421-quillfeather-way')
  assert.equal(slugify("  12 O'Brien Ct. #4 "), '12-o-brien-ct-4')
  assert.equal(slugify('88 N.W. 3rd St'), '88-n-w-3rd-st')
  assert.equal(slugify('Ünïcode Rd'), 'unicode-rd')
  assert.equal(slugify('12 La Cañada Way'), '12-la-canada-way')
  assert.equal(slugify('45 Café Straße'), '45-cafe-stra-e')
  assert.equal(slugify('日本語 123'), '123')
  assert.equal(slugify('---'), '')
  assert.equal(slugify(''), '')
})

test('addressSlug joins the line and the unit', () => {
  assert.equal(addressSlug('7421 Quillfeather Way'), '7421-quillfeather-way')
  assert.equal(addressSlug('7633 Thistledown Loop', 'Unit A'), '7633-thistledown-loop-unit-a')
  assert.equal(addressSlug('7633 Thistledown Loop', null), '7633-thistledown-loop')
  assert.equal(addressSlug('7633 Thistledown Loop', ''), '7633-thistledown-loop')
})

test('addressSlug throws on empty and reserved results', () => {
  assert.throws(() => addressSlug('###'), /no letters or digits/)
  assert.throws(() => addressSlug('  ', ' '), /no letters or digits/)
  assert.throws(() => addressSlug('Rentals'), /reserved/)
  assert.throws(() => addressSlug('Homes for Sale'), /reserved/)
  assert.doesNotThrow(() => addressSlug('1 Rentals Way'))
})

test('uniqueSlug counts up from -2', () => {
  assert.equal(uniqueSlug('a', new Set()), 'a')
  assert.equal(uniqueSlug('a', new Set(['a'])), 'a-2')
  assert.equal(uniqueSlug('a', new Set(['a', 'a-2', 'a-3'])), 'a-4')
  assert.equal(uniqueSlug('a', new Set(['a-2'])), 'a')
})

test('citySlug', () => {
  assert.equal(citySlug('Citrus Heights'), 'citrus-heights')
  assert.equal(citySlug("St. Mary's"), 'st-mary-s')
})

test('short ids are 8 characters of a-z0-9 and vary', () => {
  const ids = new Set<string>()
  for (let index = 0; index < 500; index += 1) {
    const id = newShortId()
    assert.match(id, /^[a-z0-9]{8}$/)
    ids.add(id)
  }
  assert.ok(ids.size > 495)
})

test('short ids use the whole alphabet', () => {
  const seen = new Set<string>()
  for (let index = 0; index < 400; index += 1) for (const char of newShortId()) seen.add(char)
  assert.equal(seen.size, 36)
})

test('isShortId and isUuid', () => {
  assert.equal(isShortId('k3x9q2ab'), true)
  assert.equal(isShortId('K3x9q2ab'), false)
  assert.equal(isShortId('k3x9q2a'), false)
  assert.equal(isShortId('k3x9q2abc'), false)
  assert.equal(isShortId('k3x9q2a-'), false)
  assert.equal(isUuid('3f0c1f52-7a0e-4a52-9a43-0b6c7a0f6c11'), true)
  assert.equal(isUuid('3F0C1F52-7A0E-4A52-9A43-0B6C7A0F6C11'), true)
  assert.equal(isUuid('3f0c1f52-7a0e-4a52-9a43-0b6c7a0f6c1'), false)
  assert.equal(isUuid('not-a-uuid'), false)
})
