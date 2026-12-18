import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanCensusName, unusableCensusName } from '../../scripts/addresses/zip-reference.ts'

// [Census name, cleaned name, usable as a city name]
const NAMES: [string, string, boolean][] = [
  ['Citrus Heights city', 'Citrus Heights', true],
  ['Urban Honolulu CDP', 'Honolulu', true],
  ['San Buenaventura (Ventura) city', 'Ventura', true],
  ['Nashville-Davidson metropolitan government (balance)', 'Nashville', true],
  ['Kansas City city', 'Kansas City', true],
  ['Carson City', 'Carson City', true],
  ['Hill town', 'Hill', true],
  ['Boise City city', 'Boise', true],
  ['Indianapolis city (balance)', 'Indianapolis', true],
  ['Dallas CCD', 'Dallas', true],
  ['District 1', 'District 1', false],
  ['Unorganized Territory of Aroostook', 'Unorganized Territory of Aroostook', false],
  ['County subdivisions not defined', 'County subdivisions not defined', false],
  ['Lexington-Fayette urban county', 'Lexington', true],
  ['Anchorage municipality', 'Anchorage', true],
  ['Bristol township', 'Bristol', true],
  ['Mount Pleasant village', 'Mount Pleasant', true],
  ['Sacramento city and borough', 'Sacramento', true],
  ['  Fair Oaks CDP  ', 'Fair Oaks', true],
  ['Santa Rosa Unified County', 'Santa Rosa Unified County', true],
  ['', '', false],
]

for (const [raw, cleaned, usable] of NAMES) {
  test(`census name "${raw}"`, () => {
    assert.equal(cleanCensusName(raw), cleaned)
    assert.equal(!unusableCensusName(cleaned), usable)
  })
}

test('census name: only one trailing descriptor is removed', () => {
  assert.equal(cleanCensusName('Kansas City city'), 'Kansas City')
  assert.equal(cleanCensusName('Smith town township'), 'Smith town')
})
