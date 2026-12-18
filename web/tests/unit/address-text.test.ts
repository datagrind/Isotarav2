import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSlug, keyPrefix, normalizeState, normalizeZip, parseSearch, parseTyped } from '../../lib/listings/addresses/text.ts'

test('parseTyped: number only', () => {
  const typed = parseTyped('7501')
  assert.deepEqual(typed, { numberKey: '7501', completeKeys: [], lastSlug: '', lastKey: '', plain: '7501' })
})

test('parseTyped: an unfinished last word only filters', () => {
  const typed = parseTyped('7501 Sunrise Bl')
  assert.ok(typed)
  assert.equal(keyPrefix(typed), '7501-sunrise')
  assert.equal(typed.lastSlug, 'bl')
  assert.equal(typed.plain, '7501-sunrise-bl')
})

test('parseTyped: a trailing space finishes the last word', () => {
  const typed = parseTyped('7501 Sunrise Boulevard ')
  assert.ok(typed)
  assert.equal(keyPrefix(typed), '7501-sunrise-blvd')
  assert.equal(typed.lastSlug, '')
})

test('parseTyped: an unfinished word is also shortened as a key', () => {
  const typed = parseTyped('7501 sunrise boulevard')
  assert.ok(typed)
  assert.equal(typed.lastSlug, 'boulevard')
  assert.equal(typed.lastKey, 'blvd')
  assert.equal(typed.plain, '7501-sunrise-boulevard')
})

test('parseTyped: house numbers with letters and hyphens, punctuation and extra spaces', () => {
  assert.equal(parseTyped('7501A')?.numberKey, '7501a')
  assert.equal(parseTyped('12-14 Hill Terrace ')?.numberKey, '12-14')
  assert.equal(keyPrefix(parseTyped('  12-14   hill   terrace ')!), '12-14-hl-ter')
  assert.equal(parseTyped('7501, Sunrise Blvd.')?.completeKeys[0], 'sunrise')
  assert.equal(parseTyped('#12 Main')?.numberKey, '12')
})

test('parseTyped: words with no letters or digits are ignored', () => {
  const typed = parseTyped('7501 - sunrise')
  assert.ok(typed)
  assert.deepEqual(typed.completeKeys, [])
  assert.equal(typed.lastSlug, 'sunrise')
})

test('parseTyped: text that does not start with a number gives null', () => {
  assert.equal(parseTyped(''), null)
  assert.equal(parseTyped('   '), null)
  assert.equal(parseTyped('sunrise blvd'), null)
  assert.equal(parseTyped('sunrise 7501'), null)
  assert.equal(parseTyped('---'), null)
  assert.equal(parseTyped('x'.repeat(300)), null)
  assert.equal(parseTyped(undefined as unknown as string), null)
})

test('normalizers: state, ZIP and slug', () => {
  assert.equal(normalizeState(' ca '), 'CA')
  assert.equal(normalizeState('Dc'), 'DC')
  assert.equal(normalizeState('XX'), null)
  assert.equal(normalizeState('CAL'), null)
  assert.equal(normalizeState(null), null)
  assert.equal(normalizeZip('95610'), '95610')
  assert.equal(normalizeZip(' 03243 '), '03243')
  assert.equal(normalizeZip('9561'), null)
  assert.equal(normalizeZip('95610-1234'), null)
  assert.equal(normalizeZip('9561a'), null)
  assert.equal(isSlug('citrus-heights'), true)
  assert.equal(isSlug('Citrus-Heights'), false)
  assert.equal(isSlug('citrus--heights'), false)
  assert.equal(isSlug('-a'), false)
  assert.equal(isSlug(''), false)
  assert.equal(isSlug('a/b'), false)
})

test('parseSearch: ZIP at the end', () => {
  const parsed = parseSearch('7501 sunrise blvd 95610')
  assert.ok(parsed)
  assert.equal(parsed.zip, '95610')
  assert.equal(parsed.state, null)
  assert.equal(parsed.street, '7501 sunrise blvd')
  assert.equal(parseSearch('7501 sunrise blvd 95610-1234')?.zip, '95610')
})

test('parseSearch: city after a comma, then the state', () => {
  const parsed = parseSearch('7501 Sunrise Blvd, Citrus Heights, CA')
  assert.ok(parsed)
  assert.equal(parsed.state, 'CA')
  assert.equal(parsed.commaCity, 'citrus-heights')
  assert.equal(parsed.street, '7501 Sunrise Blvd')
  assert.equal(parsed.zip, null)
})

test('parseSearch: state and ZIP, with and without commas', () => {
  const plain = parseSearch('7501 sunrise blvd citrus heights ca 95610')
  assert.ok(plain)
  assert.equal(plain.zip, '95610')
  assert.equal(plain.state, 'CA')
  assert.equal(plain.commaCity, null)
  assert.equal(plain.runs[0].slug, 'sunrise-blvd-citrus-heights')
  const run = plain.runs.find((candidate) => candidate.slug === 'citrus-heights')
  assert.equal(run?.street, '7501 sunrise blvd')
  const commas = parseSearch('7501 Sunrise Blvd, Citrus Heights, CA, 95610')
  assert.equal(commas?.commaCity, 'citrus-heights')
  assert.equal(commas?.zip, '95610')
  assert.equal(parseSearch('7501 Sunrise Blvd, Citrus Heights, CA 95610')?.commaCity, 'citrus-heights')
})

test('parseSearch: no place, or no house number, gives null', () => {
  assert.equal(parseSearch(''), null)
  assert.equal(parseSearch('7501'), null)
  assert.equal(parseSearch('95610'), null)
  assert.equal(parseSearch('7501 sunrise blvd'), null)
  assert.equal(parseSearch('sunrise blvd citrus heights ca'), null)
  assert.equal(parseSearch('ca 95610'), null)
  assert.equal(parseSearch('7501 sunrise blvd xx'), null)
  assert.equal(parseSearch('x '.repeat(200)), null)
})

test('parseSearch: a 5-digit house number is not a ZIP when it is the first word', () => {
  assert.equal(parseSearch('12345'), null)
  const parsed = parseSearch('12345 main st 95610')
  assert.equal(parsed?.zip, '95610')
  assert.equal(parsed?.street, '12345 main st')
})
