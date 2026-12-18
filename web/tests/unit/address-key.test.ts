import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { addressKey, addressKeyOf, wordPairs } from '../../lib/listings/addresses/key.ts'
import { slugify } from '../../lib/listings/slug.ts'

interface KeyCase {
  text: string
  slug: string
  key: string
}

const cases: KeyCase[] = JSON.parse(
  readFileSync(new URL('../fixtures/address-keys.json', import.meta.url), 'utf8'),
)

test('address keys: every shared case gives its slug and its key', () => {
  assert.ok(cases.length >= 81)
  for (const c of cases) {
    assert.equal(slugify(c.text), c.slug, `slug of "${c.text}"`)
    assert.equal(addressKey(c.slug), c.key, `key of "${c.slug}"`)
    assert.equal(addressKeyOf(c.text), c.key, `key of text "${c.text}"`)
  }
})

test('address keys: a key is its own key', () => {
  for (const c of cases) assert.equal(addressKey(c.key), c.key)
})

test('address keys: the word-pair table is usable as a rule', () => {
  const pairs = wordPairs()
  assert.equal(pairs.size, 89)
  for (const [word, short] of pairs) {
    assert.match(word, /^[a-z0-9]+$/)
    assert.match(short, /^[a-z0-9]+$/)
    assert.equal(pairs.has(short), false, `"${short}" is both a short form and a source word`)
    assert.equal(addressKey(word), short)
  }
})

test('address keys: only whole parts are replaced, and number plus street composes', () => {
  assert.equal(addressKey('21-northgate-road'), '21-northgate-rd')
  assert.equal(addressKey('14-streeter-avenue'), '14-streeter-ave')
  assert.equal(addressKeyOf('7501') + '-' + addressKeyOf('Sunrise Boulevard'), addressKeyOf('7501 Sunrise Boulevard'))
})
