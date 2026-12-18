import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  breadcrumbJsonLd,
  itemListJsonLd,
  listingJsonLd,
  organizationJsonLd,
  propertyPageJsonLd,
  prune,
  residenceJsonLd,
  residenceType,
  websiteJsonLd,
} from '../../lib/listings/jsonld.ts'
import type { Market, Property, PropertyPageData, PublicListingDetail } from '../../lib/listings/types.ts'

process.env.NEXT_PUBLIC_SITE_URL = 'https://listings.example.test'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example.test'

const market: Market = {
  zip: '95610',
  city: 'Citrus Heights',
  city_slug: 'citrus-heights',
  state: 'CA',
  county: 'Sacramento',
  active: true,
  created_at: '2026-12-01T00:00:00Z',
}

const property: Property = {
  id: '3f0c1f52-7a0e-4a52-9a43-0b6c7a0f6c11',
  zip: '95610',
  state: 'CA',
  city: 'Citrus Heights',
  city_slug: 'citrus-heights',
  address_line: '7421 Quillfeather Way',
  unit: null,
  address_slug: '7421-quillfeather-way',
  address_key: '7421-quillfeather-way',
  county_fips: null,
  tract_geoid: null,
  county: 'Sacramento',
  apn: '999-0100-001-0000',
  lat: null,
  lng: null,
  property_type: 'single_family',
  beds: 3,
  baths: 2,
  sqft: 1480,
  lot_sqft: 6100,
  year_built: 1978,
  source: 'sample',
  source_ref: 'sample-0001',
  source_updated_at: '2026-12-01T00:00:00Z',
  is_sample: true,
  created_by: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
}

const listing: PublicListingDetail = {
  id: '9b2f6c1e-0d4b-4a6e-8a55-2f1f1c1c9a01',
  short_id: 'k3x9q2ab',
  property_id: property.id,
  kind: 'rent',
  price_cents: 215000,
  beds: 3,
  baths: 2.5,
  sqft: 1500,
  unit_label: null,
  title: 'Bright three-bedroom near the park',
  description: 'Fresh paint, fenced yard.',
  available_on: '2027-01-15',
  source: 'user',
  published_at: '2026-12-10T18:00:00Z',
  expires_at: '2027-02-08T18:00:00Z',
  updated_at: '2026-12-10T18:00:00Z',
  state: 'CA',
  city: 'Citrus Heights',
  city_slug: 'citrus-heights',
  zip: '95610',
  address_line: '7421 Quillfeather Way',
  unit: null,
  address_slug: '7421-quillfeather-way',
  property_type: 'single_family',
  year_built: 1978,
  is_sample: true,
  cover_path: 'user-1/a.png',
  photo_count: 1,
  photos: [
    {
      id: 'p1',
      listing_id: '9b2f6c1e-0d4b-4a6e-8a55-2f1f1c1c9a01',
      claim_id: null,
      storage_path: 'user-1/a.png',
      width: 1200,
      height: 800,
      alt: 'Front of the home',
      sort: 0,
      uploaded_by: 'user-1',
      created_at: '2026-12-10T18:00:00Z',
    },
  ],
}

const pageUrl = 'https://listings.example.test/ca/citrus-heights/7421-quillfeather-way'

function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((item) => allStrings(item, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => allStrings(item, out))
  return out
}

function hasEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true
  if (Array.isArray(value)) return value.length === 0 || value.some(hasEmpty)
  if (typeof value === 'object') return Object.values(value).some(hasEmpty)
  return false
}

test('prune removes empty values and objects left with only a type', () => {
  assert.deepEqual(
    prune({ a: 1, b: null, c: '', d: [], e: { '@type': 'X', v: null }, f: { '@type': 'Y', v: 0 }, g: [null, 'x'] }),
    { a: 1, f: { '@type': 'Y', v: 0 }, g: ['x'] },
  )
})

test('organization and website use the public origin', () => {
  const org = organizationJsonLd()
  const site = websiteJsonLd()
  assert.equal(org['@type'], 'Organization')
  assert.equal(org.url, 'https://listings.example.test')
  assert.equal(org.logo, 'https://listings.example.test/mark.svg')
  assert.equal(site['@type'], 'WebSite')
  assert.deepEqual(site.publisher, { '@id': org['@id'] })
})

test('breadcrumbs are positioned from 1 with absolute URLs', () => {
  const crumbs = breadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Citrus Heights, CA', path: '/ca/citrus-heights' },
  ])
  assert.deepEqual(crumbs.itemListElement, [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://listings.example.test' },
    { '@type': 'ListItem', position: 2, name: 'Citrus Heights, CA', item: 'https://listings.example.test/ca/citrus-heights' },
  ])
})

test('item list counts its items; an empty list has no element array', () => {
  const list = itemListJsonLd({
    name: 'Rentals in Citrus Heights, CA',
    path: '/ca/citrus-heights/rentals',
    items: [{ name: '7421 Quillfeather Way', path: '/ca/citrus-heights/7421-quillfeather-way' }],
  })
  assert.equal(list.numberOfItems, 1)
  assert.equal((list.itemListElement as { url: string }[])[0].url, pageUrl)
  const empty = itemListJsonLd({ name: 'x', path: '/x', items: [] })
  assert.equal(empty.numberOfItems, 0)
  assert.equal('itemListElement' in empty, false)
})

test('a home maps to the right schema.org type and carries only known facts', () => {
  assert.equal(residenceType('single_family'), 'SingleFamilyResidence')
  assert.equal(residenceType('condo'), 'Apartment')
  assert.equal(residenceType('land'), 'Place')
  const home = residenceJsonLd(property)
  assert.equal(home['@type'], 'SingleFamilyResidence')
  assert.equal(home.url, pageUrl)
  assert.deepEqual(home.address, {
    '@type': 'PostalAddress',
    streetAddress: '7421 Quillfeather Way',
    addressLocality: 'Citrus Heights',
    addressRegion: 'CA',
    postalCode: '95610',
    addressCountry: 'US',
  })
  assert.equal(home.numberOfBedrooms, 3)
  assert.deepEqual(home.floorSize, { '@type': 'QuantitativeValue', value: 1480, unitCode: 'FTK' })
  assert.equal(home.yearBuilt, 1978)
  assert.equal('image' in home, false)
  assert.equal('geo' in home, false)

  const unknown = residenceJsonLd({ ...property, beds: null, baths: null, sqft: null, year_built: null })
  for (const key of ['numberOfBedrooms', 'numberOfBathroomsTotal', 'floorSize', 'yearBuilt']) {
    assert.equal(key in unknown, false, key)
  }
  const land = residenceJsonLd({ ...property, property_type: 'land' })
  assert.equal(land['@type'], 'Place')
  assert.equal('numberOfBedrooms' in land, false)
})

test('a rental listing has a monthly offer and no contact details', () => {
  const node = listingJsonLd(listing, property)
  const offer = node.offers as Record<string, unknown>
  assert.equal(node['@type'], 'RealEstateListing')
  assert.equal(node.url, pageUrl)
  assert.equal(node.datePosted, '2026-12-10T18:00:00Z')
  assert.deepEqual(node.image, ['https://db.example.test/storage/v1/object/public/listing-photos/user-1/a.png'])
  assert.equal(offer.price, '2150.00')
  assert.equal(offer.priceCurrency, 'USD')
  assert.equal(offer.businessFunction, 'http://purl.org/goodrelations/v1#LeaseOut')
  assert.equal(offer.validThrough, '2027-02-08T18:00:00Z')
  assert.deepEqual(offer.priceSpecification, {
    '@type': 'UnitPriceSpecification',
    price: '2150.00',
    priceCurrency: 'USD',
    unitCode: 'MON',
  })
  const text = JSON.stringify(node)
  for (const banned of ['email', 'telephone', 'seller', 'posted_by']) assert.equal(text.includes(banned), false, banned)
})

test('a sale listing sells and has no unit price', () => {
  const offer = listingJsonLd({ ...listing, kind: 'sale', price_cents: 48900000, available_on: null }, property)
    .offers as Record<string, unknown>
  assert.equal(offer.price, '489000.00')
  assert.equal(offer.businessFunction, 'http://purl.org/goodrelations/v1#Sell')
  assert.equal('priceSpecification' in offer, false)
  assert.equal('availabilityStarts' in offer, false)
})

test('the property page emits home, listings and breadcrumbs with no empty values', () => {
  const data: PropertyPageData = { property, indexable: true, sales: [], listings: [listing], ownerDetails: null }
  const nodes = propertyPageJsonLd(data)
  assert.deepEqual(
    nodes.map((node) => node['@type']),
    ['SingleFamilyResidence', 'RealEstateListing', 'BreadcrumbList'],
  )
  // The active listing's facts and photos describe the home.
  assert.equal(nodes[0].numberOfBathroomsTotal, 2.5)
  assert.equal((nodes[0].image as string[]).length, 1)
  assert.equal(hasEmpty(nodes), false)
  for (const value of allStrings(nodes)) {
    if (/^(\/|home\d)/.test(value)) assert.fail(`relative URL in JSON-LD: ${value}`)
    assert.equal(/home\d\.webp/.test(value), false, 'illustrated covers must never be emitted as images')
  }

  const bare = propertyPageJsonLd({ property, indexable: true, sales: [], listings: [], ownerDetails: null })
  assert.deepEqual(
    bare.map((node) => node['@type']),
    ['SingleFamilyResidence', 'BreadcrumbList'],
  )
  assert.equal(bare[0].numberOfBathroomsTotal, 2)
})
