// What a property URL resolves to (docs/listings/ADDRESSES.md 4.6): a home with a row, a redirect to
// the canonical spelling, or a bare page rendered from the address file. Opening a page never writes.
// An AddressStoreError from the reader is not caught: the request fails and the page is not cached.

import { addressKey, findAddress } from './addresses/index.ts'
import type { AddressHit } from './addresses/index.ts'
import { getPropertyByKey, getPropertyPageData } from './queries.ts'
import type { Property, PropertyPageData } from './types.ts'
import { propertyPath } from './urls.ts'

export type ResolvedPropertyPage =
  | { kind: 'home'; data: PropertyPageData }
  | { kind: 'redirect'; path: string }
  | { kind: 'bare'; hit: AddressHit }

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

export async function resolvePropertyPage(
  state: string,
  city: string,
  address: string,
): Promise<ResolvedPropertyPage | null> {
  if (!/^[a-z]{2}$/.test(state) || !SLUG.test(city) || !SLUG.test(address)) return null

  const data = await getPropertyPageData(state, city, address)
  if (data) return { kind: 'home', data }

  const row = await getPropertyByKey(state, city, addressKey(address))
  if (row) return { kind: 'redirect', path: propertyPath(row) }

  const hit = await findAddress(state, city, address)
  if (!hit) return null
  if (hit.addressSlug !== address) {
    return { kind: 'redirect', path: propertyPath({ state: hit.state, city_slug: hit.citySlug, address_slug: hit.addressSlug }) }
  }
  return { kind: 'bare', hit }
}

/**
 * A `Property` shaped from an address-file hit, so the fact providers (which take a Property) can
 * load the enrichment of a bare page. It is never stored and never shown as a home row: the id is
 * the nil UUID and every field the file does not know is null or empty.
 */
export function propertyFromHit(hit: AddressHit): Property {
  const now = new Date().toISOString()
  return {
    id: '00000000-0000-0000-0000-000000000000',
    zip: hit.zip,
    state: hit.state,
    city: hit.city,
    city_slug: hit.citySlug,
    address_line: hit.addressLine,
    unit: null,
    address_slug: hit.addressSlug,
    address_key: hit.key,
    county: hit.county,
    county_fips: hit.countyFips,
    tract_geoid: hit.tractGeoid,
    apn: null,
    lat: hit.lat,
    lng: hit.lon,
    property_type: 'other',
    beds: null,
    baths: null,
    sqft: null,
    lot_sqft: null,
    year_built: null,
    source: 'overture',
    source_ref: null,
    source_updated_at: null,
    is_sample: false,
    created_by: null,
    created_at: now,
    updated_at: now,
  }
}
