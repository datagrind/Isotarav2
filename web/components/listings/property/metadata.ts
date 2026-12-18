// Metadata helpers shared by the property page and the share page.
import type { Metadata } from 'next'
import { OVERTURE_PROPERTY_SOURCE, USER_PROPERTY_SOURCE, indexSample } from '@/lib/listings/config'
import {
  formatAddress,
  formatCityLine,
  formatHomeSummary,
  formatPrice,
  formatStreet,
  kindLabel,
  propertyTypeLabel,
} from '@/lib/listings/format'
import type { ListingPhoto, Property, PropertyPageData, PublicListingDetail } from '@/lib/listings/types'
import { photoUrl, propertyPath } from '@/lib/listings/urls'
import type { AddressHit } from '@/lib/listings/addresses'

export type ShareImage = { url: string; width?: number; height?: number; alt: string }

/** The first real photo, else the default share image. Never an illustrated cover. */
export function shareImage(photos: ListingPhoto[], street: string): ShareImage {
  const photo = photos[0]
  if (!photo) return { url: '/og-default.png', width: 1200, height: 630, alt: 'Isotara' }
  return {
    url: photoUrl(photo.storage_path),
    ...(photo.width && photo.height ? { width: photo.width, height: photo.height } : {}),
    alt: photo.alt || `Photo of ${street}`,
  }
}

/**
 * `noindex, follow` when the home does not qualify for the index (`listings.property_indexable`:
 * a public listing, a verified claim or a public-records import) and for a sample home, unless the
 * site is told to index samples. Otherwise nothing: the default is indexable.
 */
export function propertyRobots(data: Pick<PropertyPageData, 'property' | 'indexable'>): Metadata['robots'] | undefined {
  const sample = data.property.is_sample && !indexSample()
  return !data.indexable || sample ? { index: false, follow: true } : undefined
}

/** True for a home a person added by posting, claiming or publishing at an address (not a public-records import). */
export function isAddedHome(property: Pick<Property, 'source'>): boolean {
  return property.source === USER_PROPERTY_SOURCE || property.source === OVERTURE_PROPERTY_SOURCE
}

/** The page title: the listing's kind and price, or "Home details" for an added home with no public listing. */
export function propertyTitle(property: Property, listing?: PublicListingDetail): string {
  const place = `${formatStreet(property)}, ${formatCityLine(property)}`
  if (listing) return `${place} · ${kindLabel(listing.kind)} ${formatPrice(listing.price_cents, listing.kind)}`
  return isAddedHome(property) ? `${place} · Home details` : `${place} · Home facts and sale history`
}

/** One honest sentence from the known facts and, if listed, the price. */
export function describeProperty(data: PropertyPageData, listing?: PublicListingDetail): string {
  const { property } = data
  const facts = formatHomeSummary(listing ?? property)
  const head = `${propertyTypeLabel(property.property_type)} at ${formatAddress(property)}`
  const withFacts = facts ? `${head}: ${facts}` : head
  if (!listing) return `${withFacts}. ${isAddedHome(property) ? 'Public data for this address.' : 'Public record facts and sale history.'}`
  return `${withFacts}. ${kindLabel(listing.kind)} at ${formatPrice(listing.price_cents, listing.kind)}.`
}


/** Metadata of a bare page (an address that has no home row): never indexed, canonical to itself. */
export function bareMetadata(hit: AddressHit): Metadata {
  const place = `${hit.city}, ${hit.state}`
  const title = `${hit.addressLine}, ${place}${hit.zip ? ` ${hit.zip}` : ''}`
  const description = `Public data for ${hit.addressLine}, ${place}. Owners can claim this home or post a free listing.`
  const path = propertyPath({ state: hit.state, city_slug: hit.citySlug, address_slug: hit.addressSlug })
  const image = shareImage([], hit.addressLine)
  return {
    title,
    description,
    alternates: { canonical: path },
    robots: { index: false, follow: true },
    openGraph: { title, description, url: path, siteName: 'Isotara', type: 'website', images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}
