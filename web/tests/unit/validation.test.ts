import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIMITS, MAX_PHOTO_BYTES, MAX_PHOTOS, PRICE_CENTS_MAX } from '../../lib/listings/config.ts'
import {
  formValues,
  normaliseEmail,
  normalisePhone,
  parseCount,
  parseDollarsToCents,
  parseHalfSteps,
  parseIsoDate,
  readText,
  validateAddress,
  validateContact,
  validateListing,
  validateOwnerDetails,
  validatePhotoCount,
  validatePhotoMeta,
  validateSignIn,
  validateSignUp,
} from '../../lib/listings/validation.ts'

function errorsOf<T>(result: { ok: true; value: T } | { ok: false; errors: Record<string, string> }) {
  assert.equal(result.ok, false)
  return result.ok ? {} : result.errors
}
function valueOf<T>(result: { ok: true; value: T } | { ok: false; errors: Record<string, string> }): T {
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.errors))
  return (result as { ok: true; value: T }).value
}

test('readText trims, strips control characters and collapses whitespace', () => {
  assert.deepEqual(readText('  a \t b\u0000c  \n d ', 'a title', { min: 1, max: 50 }), { ok: true, value: 'a b c d' })
  assert.deepEqual(readText('Line one\r\n\r\n\r\n\r\nLine   two\u0007', 'text', { max: 50, multiline: true }), {
    ok: true,
    value: 'Line one\n\nLine two',
  })
  assert.deepEqual(readText('   ', 'a title', { min: 1, max: 5 }), { ok: false, error: 'Enter a title.' })
  assert.deepEqual(readText(undefined, 'the unit', { max: 5 }), { ok: true, value: '' })
  assert.deepEqual(readText('abcdef', 'a title', { max: 5 }), { ok: false, error: 'Shorten a title to 5 characters or fewer.' })
  assert.deepEqual(readText('abcde', 'a title', { max: 5 }), { ok: true, value: 'abcde' })
  assert.equal(readText('ab', 'the street address', { min: 3, max: 9 }).ok, false)
})

test('parseDollarsToCents', () => {
  assert.equal(parseDollarsToCents('2150'), 215000)
  assert.equal(parseDollarsToCents('2,150'), 215000)
  assert.equal(parseDollarsToCents('$2,150.50'), 215050)
  assert.equal(parseDollarsToCents('$ 2150.5'), 215050)
  assert.equal(parseDollarsToCents(' 489000 '), 48900000)
  assert.equal(parseDollarsToCents('0'), 0)
  assert.equal(parseDollarsToCents('-5'), null)
  assert.equal(parseDollarsToCents('2150.555'), null)
  assert.equal(parseDollarsToCents('2,15'), null)
  assert.equal(parseDollarsToCents('abc'), null)
  assert.equal(parseDollarsToCents('12abc'), null)
  assert.equal(parseDollarsToCents('1e3'), null)
  assert.equal(parseDollarsToCents(''), null)
  assert.equal(parseDollarsToCents('.5'), null)
  assert.equal(parseDollarsToCents('5.'), null)
})

test('parseCount and parseHalfSteps', () => {
  assert.equal(parseCount('0'), 0)
  assert.equal(parseCount('20'), 20)
  assert.equal(parseCount('21'), null)
  assert.equal(parseCount('-1'), null)
  assert.equal(parseCount('2.5'), null)
  assert.equal(parseCount('two'), null)
  assert.equal(parseHalfSteps('0'), 0)
  assert.equal(parseHalfSteps('1.5'), 1.5)
  assert.equal(parseHalfSteps('2'), 2)
  assert.equal(parseHalfSteps('20'), 20)
  assert.equal(parseHalfSteps('20.5'), null)
  assert.equal(parseHalfSteps('1.25'), null)
  assert.equal(parseHalfSteps('1.3'), null)
  assert.equal(parseHalfSteps('-1'), null)
})

test('parseIsoDate accepts real calendar dates only', () => {
  assert.equal(parseIsoDate('2027-02-01'), '2027-02-01')
  assert.equal(parseIsoDate('2028-02-29'), '2028-02-29')
  assert.equal(parseIsoDate('2027-02-29'), null)
  assert.equal(parseIsoDate('2027-13-01'), null)
  assert.equal(parseIsoDate('2027-00-10'), null)
  assert.equal(parseIsoDate('2027-4-1'), null)
  assert.equal(parseIsoDate('02/01/2027'), null)
  assert.equal(parseIsoDate(''), null)
})

test('normaliseEmail', () => {
  assert.equal(normaliseEmail('  Pat.Lee@Example.COM '), 'pat.lee@example.com')
  assert.equal(normaliseEmail('a@b.co'), 'a@b.co')
  assert.equal(normaliseEmail('no-at-sign'), null)
  assert.equal(normaliseEmail('a@b'), null)
  assert.equal(normaliseEmail('a b@c.de'), null)
  assert.equal(normaliseEmail('a@@b.co'), null)
  assert.equal(normaliseEmail(''), null)
  const longest = `${'a'.repeat(LIMITS.contactEmail - '@x.co'.length)}@x.co`
  assert.equal(longest.length, LIMITS.contactEmail)
  assert.equal(normaliseEmail(longest), longest)
  assert.equal(normaliseEmail(`a${longest}`), null)
})

test('normalisePhone', () => {
  for (const input of ['9165550100', '916-555-0100', '(916) 555-0100', '916.555.0100', '1 916 555 0100', '+1 (916) 555-0100', '1-916-555-0100']) {
    assert.equal(normalisePhone(input), '(916) 555-0100', input)
  }
  assert.equal(normalisePhone('555-0100'), null)
  assert.equal(normalisePhone('916555010'), null)
  assert.equal(normalisePhone('91655501000'), null)
  assert.equal(normalisePhone('0165550100'), null)
  assert.equal(normalisePhone('9161550100'), null)
  assert.equal(normalisePhone('call me'), null)
  assert.equal(normalisePhone('916-555-0100 x5'), null)
  assert.equal(normalisePhone('+9165550100'), null)
  assert.equal(normalisePhone(''), null)
})

test('formValues keeps string entries only', () => {
  const form = new FormData()
  form.set('title', 'Hello')
  form.append('file', new Blob(['x']), 'x.txt')
  assert.deepEqual(formValues(form), { title: 'Hello' })
})

test('validateSignUp and validateSignIn', () => {
  assert.deepEqual(valueOf(validateSignUp({ name: '  Sam   Lee ', email: ' Sam@Example.com ', password: '12345678' })), {
    name: 'Sam Lee',
    email: 'sam@example.com',
    password: '12345678',
  })
  assert.deepEqual(errorsOf(validateSignUp({ name: '', email: 'bad', password: '1234567' })), {
    name: 'Enter your name.',
    email: 'Enter a valid email address.',
    password: 'Use at least 8 characters for the password.',
  })
  assert.equal(validateSignUp({ name: 'x'.repeat(100), email: 'a@b.co', password: '12345678' }).ok, true)
  assert.equal(errorsOf(validateSignUp({ name: 'x'.repeat(101), email: 'a@b.co', password: '12345678' })).name, 'Shorten your name to 100 characters or fewer.')
  assert.equal(errorsOf(validateSignUp({})).email, 'Enter an email address.')
  assert.equal(errorsOf(validateSignUp({})).password, 'Enter a password.')
  // A password is kept exactly as typed, spaces included.
  assert.equal(valueOf(validateSignUp({ name: 'a', email: 'a@b.co', password: ' pass word ' })).password, ' pass word ')

  assert.deepEqual(valueOf(validateSignIn({ email: 'A@B.co', password: 'x' })), { email: 'a@b.co', password: 'x' })
  assert.deepEqual(Object.keys(errorsOf(validateSignIn({ email: '', password: '' }))).sort(), ['email', 'password'])
})

test('validateAddress', () => {
  assert.deepEqual(valueOf(validateAddress({ address_line: ' 7421   Quillfeather Way ', unit: ' ', zip: '95610' })), {
    addressLine: '7421 Quillfeather Way',
    unit: null,
    zip: '95610',
  })
  assert.equal(valueOf(validateAddress({ address_line: '7633 Thistledown Loop', unit: 'Unit A', zip: '95610' })).unit, 'Unit A')
  assert.equal(validateAddress({ address_line: '12 A', zip: '95610' }).ok, true)
  assert.match(errorsOf(validateAddress({ address_line: 'Quillfeather Way', zip: '95610' })).address_line, /house number/)
  assert.equal(errorsOf(validateAddress({ address_line: '12', zip: '95610' })).address_line, 'Use at least 3 characters for the street address.')
  assert.equal(validateAddress({ address_line: `1 ${'a'.repeat(LIMITS.addressLine - 2)}`, zip: '95610' }).ok, true)
  assert.match(errorsOf(validateAddress({ address_line: `1 ${'a'.repeat(LIMITS.addressLine - 1)}`, zip: '95610' })).address_line, /Shorten/)
  assert.equal(errorsOf(validateAddress({ address_line: '1 Way', zip: '9561' })).zip, 'Enter a 5-digit ZIP code.')
  assert.equal(errorsOf(validateAddress({ address_line: '1 Way', zip: '9561a' })).zip, 'Enter a 5-digit ZIP code.')
  assert.equal(errorsOf(validateAddress({ address_line: '1 Way' })).zip, 'Enter a ZIP code.')
  assert.match(errorsOf(validateAddress({ address_line: '1 Way', unit: 'u'.repeat(LIMITS.unitLabel + 1), zip: '95610' })).unit, /Shorten/)
})

const goodListing = {
  kind: 'rent',
  price: '$2,150',
  beds: '2',
  baths: '1.5',
  sqft: '1,010',
  unit_label: ' Unit A ',
  title: ' Bright   two bedroom ',
  description: 'Near the park.\n\n\n\nPets considered.',
  available_on: '2027-02-01',
}

test('validateListing accepts a full listing and an empty-optionals listing', () => {
  assert.deepEqual(valueOf(validateListing(goodListing)), {
    kind: 'rent',
    priceCents: 215000,
    beds: 2,
    baths: 1.5,
    sqft: 1010,
    unitLabel: 'Unit A',
    title: 'Bright two bedroom',
    description: 'Near the park.\n\nPets considered.',
    availableOn: '2027-02-01',
  })
  const minimal = valueOf(validateListing({ kind: 'sale', price: '489000', title: 'T', description: 'D' }))
  assert.deepEqual(minimal, {
    kind: 'sale',
    priceCents: 48_900_000,
    beds: null,
    baths: null,
    sqft: null,
    unitLabel: null,
    title: 'T',
    description: 'D',
    availableOn: null,
  })
  assert.equal(valueOf(validateListing({ ...goodListing, beds: '0' })).beds, 0)
})

test('validateListing price boundaries', () => {
  const price = (kind: string, value: string) => validateListing({ ...goodListing, kind, price: value })
  assert.equal(price('rent', '100000').ok, true)
  assert.match(errorsOf(price('rent', '100000.01')).price, /^Check the price/)
  assert.equal(price('sale', '1000').ok, true)
  assert.match(errorsOf(price('sale', '999.99')).price, /^Check the price/)
  assert.equal(errorsOf(price('rent', '0')).price, 'Enter a price above $0.')
  assert.equal(price('rent', '0.01').ok, true)
  assert.equal(valueOf(price('rent', '0.01')).priceCents, 1)
  assert.equal(price('sale', '999,999,999.99').ok, true)
  assert.equal(valueOf(price('sale', '999,999,999.99')).priceCents, PRICE_CENTS_MAX)
  assert.equal(errorsOf(price('sale', '1,000,000,000')).price, 'Enter a price below $1 billion.')
  assert.match(errorsOf(price('rent', '-5')).price, /^Enter the price in dollars/)
  assert.match(errorsOf(price('rent', '12.345')).price, /^Enter the price in dollars/)
  assert.equal(errorsOf(price('rent', '')).price, 'Enter a price.')
})

test('validateListing rejects bad fields and reports every one', () => {
  const bad = errorsOf(
    validateListing({
      kind: 'lease',
      price: 'abc',
      beds: '21',
      baths: '1.2',
      sqft: '49',
      unit_label: 'u'.repeat(LIMITS.unitLabel + 1),
      title: '',
      description: '',
      available_on: '2027-02-30',
    }),
  )
  assert.deepEqual(Object.keys(bad).sort(), ['available_on', 'baths', 'beds', 'kind', 'price', 'sqft', 'title', 'unit_label', 'description'].sort())
  assert.equal(bad.kind, 'Choose rent or sale.')
  assert.equal(bad.title, 'Enter a title.')
  assert.equal(bad.description, 'Enter a description.')
  assert.equal(validateListing({ ...goodListing, sqft: '50' }).ok, true)
  assert.equal(validateListing({ ...goodListing, sqft: '100000' }).ok, true)
  assert.match(errorsOf(validateListing({ ...goodListing, sqft: '100001' })).sqft, /Enter square feet/)
  assert.equal(validateListing({ ...goodListing, beds: '20', baths: '20' }).ok, true)
  assert.equal(validateListing({ ...goodListing, title: 't'.repeat(LIMITS.title) }).ok, true)
  assert.match(errorsOf(validateListing({ ...goodListing, title: 't'.repeat(LIMITS.title + 1) })).title, /Shorten a title to 120/)
  assert.equal(validateListing({ ...goodListing, description: 'd'.repeat(LIMITS.description) }).ok, true)
  assert.match(errorsOf(validateListing({ ...goodListing, description: 'd'.repeat(LIMITS.description + 1) })).description, /Shorten a description to 5000/)
})

test('validateContact needs a name and an email or a phone', () => {
  assert.deepEqual(valueOf(validateContact({ contact_name: ' Sam ', contact_email: 'Sam@Example.com', contact_phone: '916 555 0100' })), {
    name: 'Sam',
    email: 'sam@example.com',
    phone: '(916) 555-0100',
  })
  assert.deepEqual(valueOf(validateContact({ contact_name: 'Sam', contact_phone: '9165550100' })), {
    name: 'Sam',
    email: null,
    phone: '(916) 555-0100',
  })
  assert.deepEqual(valueOf(validateContact({ contact_name: 'Sam', contact_email: 'a@b.co' })).phone, null)
  assert.match(errorsOf(validateContact({ contact_name: 'Sam' })).contact_email, /email address or a phone number/)
  assert.equal(errorsOf(validateContact({ contact_name: '', contact_email: 'a@b.co' })).contact_name, 'Enter a contact name.')
  assert.equal(errorsOf(validateContact({ contact_name: 'S', contact_email: 'nope' })).contact_email, 'Enter a valid email address.')
  assert.match(errorsOf(validateContact({ contact_name: 'S', contact_phone: '12345' })).contact_phone, /US phone number/)
  // A good email does not rescue a bad phone.
  assert.ok(errorsOf(validateContact({ contact_name: 'S', contact_email: 'a@b.co', contact_phone: '12' })).contact_phone)
})

test('validateOwnerDetails and its features list', () => {
  const ok = valueOf(
    validateOwnerDetails({
      description: ' New roof   in 2024. ',
      beds: '3',
      baths: '2',
      sqft: '1480',
      features: 'Fireplace, new roof\nfireplace\n  Solar panels  ,, ',
    }),
  )
  assert.deepEqual(ok, {
    description: 'New roof in 2024.',
    beds: 3,
    baths: 2,
    sqft: 1480,
    features: ['Fireplace', 'new roof', 'Solar panels'],
  })
  assert.deepEqual(valueOf(validateOwnerDetails({})), { description: '', beds: null, baths: null, sqft: null, features: [] })
  const twenty = Array.from({ length: LIMITS.features }, (_, index) => `feature ${index}`).join(', ')
  assert.equal(valueOf(validateOwnerDetails({ features: twenty })).features.length, 20)
  assert.equal(errorsOf(validateOwnerDetails({ features: `${twenty}, one more` })).features, 'Use 20 features or fewer.')
  assert.match(errorsOf(validateOwnerDetails({ features: 'f'.repeat(LIMITS.featureLength + 1) })).features, /60 characters or fewer/)
  assert.equal(validateOwnerDetails({ features: 'f'.repeat(LIMITS.featureLength) }).ok, true)
  assert.match(errorsOf(validateOwnerDetails({ description: 'd'.repeat(LIMITS.description + 1) })).description, /Shorten the description/)
  assert.ok(errorsOf(validateOwnerDetails({ beds: 'x', baths: '1.7', sqft: '10' })).sqft)
})

test('validatePhotoMeta and validatePhotoCount', () => {
  assert.equal(validatePhotoMeta({ type: 'image/jpeg', size: 1000 }), null)
  assert.equal(validatePhotoMeta({ type: 'image/png', size: MAX_PHOTO_BYTES }), null)
  assert.equal(validatePhotoMeta({ type: 'image/webp', size: 1 }), null)
  assert.equal(validatePhotoMeta({ type: 'image/gif', size: 1000 }), 'Use a JPEG, PNG or WebP photo.')
  assert.equal(validatePhotoMeta({ type: 'application/pdf', size: 1000 }), 'Use a JPEG, PNG or WebP photo.')
  assert.equal(validatePhotoMeta({ type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 }), 'Use a photo under 8 MB.')
  assert.ok(validatePhotoMeta({ type: 'image/jpeg', size: 0 }))
  assert.equal(validatePhotoCount(MAX_PHOTOS - 2, 2), null)
  assert.match(validatePhotoCount(MAX_PHOTOS - 2, 3) ?? '', /Add 2 photos or fewer/)
  assert.match(validatePhotoCount(MAX_PHOTOS, 1) ?? '', /already has 12 photos/)
})
