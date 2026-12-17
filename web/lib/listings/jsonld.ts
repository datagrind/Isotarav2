// schema.org JSON-LD builders. Pure functions: data in, plain objects out.
// Rules: only real values are emitted (null, undefined, empty strings and empty arrays are
// pruned); every URL is absolute; contact details and the illustrated placeholder covers never
// appear. Render the result with components/site/JsonLd.

import { SITE_DESCRIPTION, SITE_NAME } from './config.ts'
import { formatAddress, formatStreet } from './format.ts'
import type { Property, PropertyPageData, PropertyType, PublicListingDetail } from './types.ts'
import { absoluteUrl, photoUrl, propertyPath } from './urls.ts'

export type JsonLdNode = Record<string, unknown>

const CONTEXT = 'https://schema.org'

/** Removes null, undefined, '' and [] recursively, and objects left with nothing but an @type. */
export function prune<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => prune(item)).filter((item) => !isEmpty(item)) as T
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, raw] of Object.entries(value)) {
      const cleaned = prune(raw)
      if (!isEmpty(cleaned)) out[key] = cleaned
    }
    return out as T
  }
  return value
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') {
    const keys = Object.keys(value)
    return keys.length === 0 || (keys.length === 1 && keys[0] === '@type')
  }
  return false
}

function organizationId(): string {
  return `${absoluteUrl('/')}/#organization`
}

export function organizationJsonLd(): JsonLdNode {
  return prune({
    '@context': CONTEXT,
    '@type': 'Organization',
    '@id': organizationId(),
    name: SITE_NAME,
    url: absoluteUrl('/'),
    logo: absoluteUrl('/mark.svg'),
  })
}

export function websiteJsonLd(): JsonLdNode {
  return prune({
    '@context': CONTEXT,
    '@type': 'WebSite',
    '@id': `${absoluteUrl('/')}/#website`,
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: absoluteUrl('/'),
    publisher: { '@id': organizationId() },
  })
}

/** `items` run from the home page to the current page; `path` is a site path such as `/ca/citrus-heights`. */
export function breadcrumbJsonLd(items: { name: string; path: string }[]): JsonLdNode {
  return prune({
    '@context': CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  })
}

/** The list of homes or listings a city or landing page shows, in display order. */
export function itemListJsonLd(list: { name: string; path: string; items: { name: string; path: string }[] }): JsonLdNode {
  return prune({
    '@context': CONTEXT,
    '@type': 'ItemList',
    name: list.name,
    url: absoluteUrl(list.path),
    numberOfItems: list.items.length,
    itemListElement: list.items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: absoluteUrl(item.path),
    })),
  })
}

/**
 * schema.org type for a home. Bedrooms, bathrooms, floor size and year built are Accommodation
 * properties, so every type that carries them is an Accommodation subtype. Land is a plain Place.
 */
const RESIDENCE_TYPE: Record<PropertyType, string> = {
  single_family: 'SingleFamilyResidence',
  condo: 'Apartment',
  townhouse: 'House',
  manufactured: 'House',
  multi_family: 'Accommodation',
  other: 'Accommodation',
  land: 'Place',
}

export function residenceType(type: PropertyType): string {
  return RESIDENCE_TYPE[type]
}

function homeId(property: Pick<Property, 'state' | 'city_slug' | 'address_slug'>): string {
  return `${absoluteUrl(propertyPath(property))}#home`
}

/**
 * The home itself. `facts` lets a caller pass corrected values (a verified owner's, or a
 * listing's) in place of the public record; `photoPaths` are storage paths of real photos only.
 */
export function residenceJsonLd(
  property: Property,
  options: {
    facts?: { beds?: number | null; baths?: number | null; sqft?: number | null }
    photoPaths?: string[]
  } = {},
): JsonLdNode {
  const isPlace = property.property_type === 'land'
  const beds = options.facts?.beds ?? property.beds
  const baths = options.facts?.baths ?? property.baths
  const sqft = options.facts?.sqft ?? property.sqft
  return prune({
    '@context': CONTEXT,
    '@type': residenceType(property.property_type),
    '@id': homeId(property),
    name: formatAddress(property),
    url: absoluteUrl(propertyPath(property)),
    address: {
      '@type': 'PostalAddress',
      streetAddress: formatStreet(property),
      addressLocality: property.city,
      addressRegion: property.state,
      postalCode: property.zip,
      addressCountry: 'US',
    },
    geo:
      property.lat !== null && property.lng !== null
        ? { '@type': 'GeoCoordinates', latitude: property.lat, longitude: property.lng }
        : null,
    numberOfBedrooms: isPlace ? null : beds,
    numberOfBathroomsTotal: isPlace ? null : baths,
    floorSize: isPlace || sqft === null ? null : { '@type': 'QuantitativeValue', value: sqft, unitCode: 'FTK' },
    yearBuilt: isPlace ? null : property.year_built,
    image: (options.photoPaths ?? []).map(photoUrl),
  })
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2)
}

/**
 * One public listing on a home: a RealEstateListing with an Offer. The canonical URL is the
 * property page. No seller or contact details are included.
 */
export function listingJsonLd(listing: PublicListingDetail, property: Property): JsonLdNode {
  const url = absoluteUrl(propertyPath(property))
  const price = dollars(listing.price_cents)
  return prune({
    '@context': CONTEXT,
    '@type': 'RealEstateListing',
    '@id': `${url}#listing-${listing.short_id}`,
    url,
    name: listing.title,
    description: listing.description,
    datePosted: listing.published_at,
    image: listing.photos.map((photo) => photoUrl(photo.storage_path)),
    about: { '@id': homeId(property) },
    offers: {
      '@type': 'Offer',
      url,
      price,
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      availabilityStarts: listing.available_on,
      validThrough: listing.expires_at,
      businessFunction:
        listing.kind === 'rent'
          ? 'http://purl.org/goodrelations/v1#LeaseOut'
          : 'http://purl.org/goodrelations/v1#Sell',
      itemOffered: { '@id': homeId(property) },
      priceSpecification:
        listing.kind === 'rent'
          ? { '@type': 'UnitPriceSpecification', price, priceCurrency: 'USD', unitCode: 'MON' }
          : null,
    },
  })
}

/**
 * Everything the property page (and the share page) emits: the home, each public listing on it,
 * and the breadcrumb trail. With `focusShortId`, that listing's facts and photos describe the home.
 */
export function propertyPageJsonLd(data: PropertyPageData, focusShortId?: string): JsonLdNode[] {
  const { property, market, listings, ownerDetails } = data
  const lead = listings.find((listing) => listing.short_id === focusShortId) ?? listings[0]
  const photoPaths = lead
    ? lead.photos.map((photo) => photo.storage_path)
    : (ownerDetails?.photos ?? []).map((photo) => photo.storage_path)
  const facts = lead
    ? { beds: lead.beds, baths: lead.baths, sqft: lead.sqft }
    : ownerDetails
      ? { beds: ownerDetails.beds, baths: ownerDetails.baths, sqft: ownerDetails.sqft }
      : undefined
  return [
    residenceJsonLd(property, { facts, photoPaths }),
    ...listings.map((listing) => listingJsonLd(listing, property)),
    breadcrumbJsonLd([
      { name: 'Home', path: '/' },
      { name: `${market.city}, ${market.state}`, path: `/${market.state.toLowerCase()}/${market.city_slug}` },
      { name: formatStreet(property), path: propertyPath(property) },
    ]),
  ]
}
