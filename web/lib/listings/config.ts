// Constants and environment switches for Isotara Listings.
// Plain TypeScript with no framework imports: Node (CLI, tests), the server and the browser can all load it.

import type { BedBucket, ListingKind } from './types.ts'

export const SITE_NAME = 'Isotara'
export const SITE_DESCRIPTION =
  'Free rental and for-sale-by-owner listings, with a public page for every home.'

/** Postgres schema that holds every Listings table. Pass to `.schema(DB_SCHEMA)`. */
export const DB_SCHEMA = 'listings'

/** Supabase Storage bucket for listing and owner photos. */
export const PHOTO_BUCKET = 'listing-photos'

/** Dates are shown in Pacific time, as in the Isotara workspace. */
export const TIME_ZONE = 'America/Los_Angeles'

/**
 * Static pages revalidate hourly. Route files must still write the literal
 * (`export const revalidate = 3600`): Next.js reads segment config statically.
 */
export const REVALIDATE_SECONDS = 3600

// --- URLs -------------------------------------------------------------------

/** URL segment for each listing kind: `/ca/citrus-heights/rentals`, `/ca/citrus-heights/homes-for-sale`. */
export const LANDING_KIND_SLUG = { rent: 'rentals', sale: 'homes-for-sale' } as const satisfies Record<
  ListingKind,
  string
>

/** Address slugs that would collide with a landing route. The database rejects them too. */
export const RESERVED_ADDRESS_SLUGS: readonly string[] = ['rentals', 'homes-for-sale']

export const BED_BUCKETS: readonly BedBucket[] = [
  { slug: 'studio', beds: 0, orMore: false, label: 'Studio' },
  { slug: '1-bedroom', beds: 1, orMore: false, label: '1 bedroom' },
  { slug: '2-bedroom', beds: 2, orMore: false, label: '2 bedroom' },
  { slug: '3-bedroom', beds: 3, orMore: false, label: '3 bedroom' },
  { slug: '4-bedroom', beds: 4, orMore: true, label: '4+ bedroom' },
]

/** Landing-page price bands in whole dollars, inclusive upper bounds. URL form: `under-2000`. */
export const PRICE_BANDS = {
  rent: [1500, 2000, 2500, 3000, 4000],
  sale: [300000, 400000, 500000, 600000, 800000],
} as const satisfies Record<ListingKind, readonly number[]>

// --- Limits -----------------------------------------------------------------

export const LISTING_TTL_DAYS = 60
export const MAX_ACTIVE_LISTINGS_PER_USER = 10

/**
 * `properties.source` of a home that a user added while posting (not from public records).
 * Such a home is indexable and in sitemaps only while it has a public listing or a verified claim
 * (`listings.property_indexable`), and it never appears in the city directory of public records.
 */
export const USER_PROPERTY_SOURCE = 'user'
/** `properties.source` of a home created from the address files when someone posts, claims or publishes at it. Indexed on the same rule as a `user` home. */
export const OVERTURE_PROPERTY_SOURCE = 'overture'
/** New addresses one account may add in 24 hours. The database enforces it. */
export const MAX_USER_HOMES_PER_DAY = 20
export const PRICE_CENTS_MAX = 99_999_999_999

export const MAX_PHOTOS = 12
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024
export const PHOTO_MIME: readonly string[] = ['image/jpeg', 'image/png', 'image/webp']

/** Text limits, enforced in validation and again by database checks. */
export const LIMITS = {
  addressLine: 200,
  unitLabel: 60,
  title: 120,
  description: 5000,
  contactName: 100,
  contactEmail: 254,
  contactPhone: 30,
  features: 20,
  featureLength: 60,
  photoAlt: 200,
  searchText: 100,
} as const

/** Cards per page on city, landing and search pages. */
export const PAGE_SIZE = 24

/** Sitemap files are split at this many URLs (the protocol allows 50,000). */
export const SITEMAP_CHUNK = 45_000

/** Illustrated covers `public/home0.webp` … `home5.webp`, used when a home has no photo. */
export const COVER_COUNT = 6

// --- Environment --------------------------------------------------------------

/** Public origin with no trailing slash. Canonicals, sitemaps and share tags are built from it. */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'http://localhost:3000'
  return raw.replace(/\/+$/, '')
}

/** True when the given (or configured) Supabase URL is a local development stack. */
export function isLocalSupabase(url: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): boolean {
  if (!url) return false
  try {
    const { hostname } = new URL(url)
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
  } catch {
    return false
  }
}

/** Sample (fictional) homes are `noindex` and left out of sitemaps unless this is on. */
export function indexSample(): boolean {
  return process.env.LISTINGS_INDEX_SAMPLE === '1'
}

/** Instant claim verification, for local testing only. Never on against a hosted project. */
export function devAutoVerify(): boolean {
  return process.env.LISTINGS_DEV_AUTO_VERIFY === '1' && isLocalSupabase()
}

/**
 * How many proxies stand between a visitor and this app and append to `X-Forwarded-For`
 * (`LISTINGS_TRUSTED_PROXY_HOPS`, 0 to 5, default 1). See `clientAddress` in `rate-limit.ts`.
 */
export function trustedProxyHops(): number {
  const raw = process.env.LISTINGS_TRUSTED_PROXY_HOPS?.trim()
  if (!raw) return 1
  const hops = Number(raw)
  return Number.isInteger(hops) && hops >= 0 && hops <= 5 ? hops : 1
}
