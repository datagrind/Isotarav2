import assert from 'node:assert/strict'
import { test } from 'node:test'
import { propertyFromHit, resolvePropertyPage } from '../../lib/listings/property-page.ts'

test('propertyFromHit shapes a never-stored Property from an address hit', () => {
  const property = propertyFromHit({
    state: 'CA', citySlug: 'san-diego', city: 'San Diego', countyFips: '06073', county: 'San Diego County',
    key: '1-main-st', number: '1', street: 'Main Street', addressLine: '1 Main Street', addressSlug: '1-main-street',
    zip: '', lat: 32.7, lon: -117.1, units: 3, tractGeoid: '06073005000', src: 'NAD',
  })
  assert.equal(property.id, '00000000-0000-0000-0000-000000000000')
  assert.equal(property.source, 'overture')
  assert.equal(property.is_sample, false)
  assert.equal(property.tract_geoid, '06073005000')
  assert.equal(property.lng, -117.1)
  assert.equal(property.beds, null)
  assert.equal(property.created_by, null)
})

test('resolvePropertyPage refuses malformed segments before reading anything', async () => {
  assert.equal(await resolvePropertyPage('CA', 'san-diego', '1-main-st'), null)
  assert.equal(await resolvePropertyPage('california', 'san-diego', '1-main-st'), null)
  assert.equal(await resolvePropertyPage('ca', 'San Diego', '1-main-st'), null)
  assert.equal(await resolvePropertyPage('ca', 'san-diego', '1-main-st-'), null)
})
