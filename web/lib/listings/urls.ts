// URL builders. Every internal link and every canonical goes through these, so the URL scheme
// has one definition. Pure functions; safe on the server, in the browser and in Node.

import { BED_BUCKETS, COVER_COUNT, LANDING_KIND_SLUG, PHOTO_BUCKET, siteUrl } from './config.ts'
import type { LandingCombo, ListingKind } from './types.ts'

type CityRef = { state: string; city_slug: string }
type HomeRef = CityRef & { address_slug: string }

/** `/ca/citrus-heights` */
export function cityPath(city: CityRef): string {
  return `/${city.state.toLowerCase()}/${city.city_slug}`
}

/** The canonical page of a home: `/ca/citrus-heights/7421-quillfeather-way` */
export function propertyPath(home: HomeRef): string {
  return `${cityPath(home)}/${home.address_slug}`
}

/** `under-2000` */
export function bandSlug(maxPrice: number): string {
  return `under-${maxPrice}`
}

/** `/ca/citrus-heights/rentals/2-bedroom/under-2000`; beds and price are optional. */
export function landingPath(city: CityRef, combo: LandingCombo): string {
  const parts = [cityPath(city), LANDING_KIND_SLUG[combo.kind]]
  if (combo.beds) parts.push(combo.beds.slug)
  if (combo.maxPrice !== null) parts.push(bandSlug(combo.maxPrice))
  return parts.join('/')
}

/** The share link of one listing: `/l/k3x9q2ab` */
export function sharePath(shortId: string): string {
  return `/l/${shortId}`
}

export type SearchParams = {
  kind?: ListingKind
  city?: string
  zip?: string
  min?: number
  max?: number
  beds?: number
  baths?: number
  q?: string
  page?: number
}

/** `/search?kind=rent&city=citrus-heights&max=2000`. Prices are whole dollars. Empty values are dropped. */
export function searchPath(params: SearchParams = {}): string {
  const query = new URLSearchParams()
  for (const key of ['kind', 'city', 'zip', 'min', 'max', 'beds', 'baths', 'q', 'page'] as const) {
    const value = params[key]
    if (value === undefined || value === '' || (key === 'page' && value === 1)) continue
    query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `/search?${text}` : '/search'
}

export const postPath = '/post'
export const dataSourcesPath = '/data-sources'
export const accountPath = '/account'
export const accountListingsPath = '/account/listings'
export const newListingPath = '/account/listings/new'
export const isotaraPublishPath = '/account/isotara'

export function editListingPath(listingId: string): string {
  return `/account/listings/${listingId}/edit`
}

/** "Are you the owner?" entry point for a home. */
export function claimPath(propertyId: string): string {
  return `/claim/${propertyId}`
}

/** "Are you the owner?" for an address that has no home row yet: `/claim/at/ca/san-diego/1234-main-st` */
export function claimAtPath(ref: HomeRef): string {
  return `/claim/at/${ref.state.toLowerCase()}/${ref.city_slug}/${ref.address_slug}`
}

/** "Claim a home by its address": the form for an address that has no page. Both values are optional prefills. */
export function claimNewPath(prefill: { zip?: string; address?: string } = {}): string {
  const query = new URLSearchParams()
  if (prefill.zip) query.set('zip', prefill.zip)
  if (prefill.address) query.set('address', prefill.address)
  const text = query.toString()
  return text ? `/claim/new?${text}` : '/claim/new'
}

/** The post form prefilled from an address that has no home row yet. */
export function newListingAtPath(ref: HomeRef): string {
  return `${newListingPath}?at=${ref.state.toLowerCase()}/${ref.city_slug}/${ref.address_slug}`
}

/** The owner's editor for a claimed home. */
export function accountHomePath(propertyId: string): string {
  return `/account/homes/${propertyId}`
}

/** False for a path whose percent-encoding is malformed (a truncated or non-UTF-8 sequence). */
export function isDecodablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname)
    return true
  } catch {
    return false
  }
}

/**
 * Only same-site paths may be used as a post-sign-in destination. Backslashes, whitespace and
 * control characters are refused outright: browsers drop tabs and newlines from a URL and read a
 * backslash as a slash, so "/\t/evil.test" would otherwise become "//evil.test".
 */
export function safeNext(next: string | null | undefined, fallback: string = accountPath): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return fallback
  if (/[\\\s\u0000-\u001f\u007f]/.test(next)) return fallback
  return next
}

export function signInPath(next?: string): string {
  return next ? `/sign-in?next=${encodeURIComponent(safeNext(next))}` : '/sign-in'
}

export function signUpPath(next?: string): string {
  return next ? `/sign-up?next=${encodeURIComponent(safeNext(next))}` : '/sign-up'
}

/** Absolute URL on the public origin, for canonicals, sitemaps, Open Graph and JSON-LD. */
export function absoluteUrl(path: string): string {
  return `${siteUrl()}${path === '/' ? '' : path}` || siteUrl()
}

/** Public URL of an uploaded photo in Supabase Storage. */
export function photoUrl(storagePath: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')
  const encoded = storagePath.split('/').map(encodeURIComponent).join('/')
  return `${base}/storage/v1/object/public/${PHOTO_BUCKET}/${encoded}`
}

/**
 * The illustrated cover for a home that has no photo: `/home0.webp` … `/home5.webp`.
 * Chosen by a stable hash of the id, so a home always shows the same illustration.
 */
export function coverPath(id: string): string {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0
  return `/home${hash % COVER_COUNT}.webp`
}

/** Finds the bed bucket for a slug such as `2-bedroom`. */
export function bedBucket(slug: string) {
  return BED_BUCKETS.find((bucket) => bucket.slug === slug) ?? null
}
