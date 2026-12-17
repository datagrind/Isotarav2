// Metadata helpers shared by the property page and the share page.
import type { Metadata } from 'next'
import { USER_PROPERTY_SOURCE, indexSample } from '@/lib/listings/config'
import { formatAddress, formatHomeSummary, formatPrice, kindLabel, propertyTypeLabel } from '@/lib/listings/format'
import type { ListingPhoto, Property, PropertyPageData, PublicListingDetail } from '@/lib/listings/types'
import { photoUrl } from '@/lib/listings/urls'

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
 * Two kinds of home stay out of the index: sample homes (fictional, unless the site is told
 * otherwise) and a home a user added while posting once it has no public listing — its page then
 * holds only a typed address, no public-record facts.
 */
export function propertyRobots(property: Property, hasPublicListing: boolean): Metadata['robots'] | undefined {
  const sample = property.is_sample && !indexSample()
  const bareUserHome = property.source === USER_PROPERTY_SOURCE && !hasPublicListing
  return sample || bareUserHome ? { index: false, follow: true } : undefined
}

/** One honest sentence from the known facts and, if listed, the price. */
export function describeProperty(data: PropertyPageData, listing?: PublicListingDetail): string {
  const { property } = data
  const facts = formatHomeSummary(listing ?? property)
  const head = `${propertyTypeLabel(property.property_type)} at ${formatAddress(property)}`
  const withFacts = facts ? `${head}: ${facts}` : head
  if (!listing) return `${withFacts}. Public record facts and sale history.`
  return `${withFacts}. ${kindLabel(listing.kind)} at ${formatPrice(listing.price_cents, listing.kind)}.`
}

