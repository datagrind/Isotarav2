// Public read queries. Every function reads through the anonymous (publishable key) client by
// default, so row-level security applies as an anonymous visitor and nothing private can leak.
// No Next.js imports: Node (tests, scripts) loads this file directly.
//
// Every function takes an optional last argument `client` so tests can pass their own client.
// A query that fails throws an Error whose message starts with the function name. "Not found" is
// null or an empty array, never a throw.

import { LIMITS, OVERTURE_PROPERTY_SOURCE, PAGE_SIZE, USER_PROPERTY_SOURCE } from './config.ts'
import type {
  ListingKind,
  ListingPhoto,
  Market,
  OwnerDetails,
  Page,
  PageRequest,
  Property,
  PropertyPageData,
  PropertySale,
  PublicCity,
  PublicListing,
  PublicListingDetail,
  SearchFilters,
} from './types.ts'
import { createAnonClient } from '../supabase/anon.ts'
import type { ListingsClient } from '../supabase/service-core.ts'

const FETCH_PAGE = 1000
const MAX_PAGE_SIZE = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type CityRef = { state: string; citySlug: string }
type PgError = { message: string; code?: string } | null

let defaultClient: ListingsClient | undefined

function anon(client?: ListingsClient): ListingsClient {
  if (client) return client
  defaultClient ??= createAnonClient()
  return defaultClient
}

function fail(fn: string, error: NonNullable<PgError>): never {
  throw new Error(`${fn}: ${error.message}`)
}

/**
 * Turns user text into a safe LIKE pattern body. `%` and `_` become literals, and the characters
 * that carry meaning in a PostgREST filter value (commas, parentheses, `*`, quotes) are replaced
 * by spaces, so the text can neither widen the match nor change the filter around it.
 */
function neutralise(text: string): string {
  return text
    .slice(0, LIMITS.searchText * 2)
    .replace(/[,()*"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.searchText)
    .replace(/[\\%_]/g, (char) => `\\${char}`)
}

function clampPage(page: PageRequest | undefined): { page: number; pageSize: number; from: number; to: number } {
  const pageNumber = Math.max(1, Math.floor(Number(page?.page) || 1))
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(page?.pageSize) || PAGE_SIZE)))
  const from = (pageNumber - 1) * pageSize
  return { page: pageNumber, pageSize, from, to: from + pageSize - 1 }
}

// ---------------------------------------------------------------------------
// Markets and properties
// ---------------------------------------------------------------------------

export async function getActiveMarkets(client?: ListingsClient): Promise<Market[]> {
  const { data, error } = await anon(client).from('markets').select('*').eq('active', true).order('zip')
  if (error) fail('getActiveMarkets', error)
  return (data ?? []) as Market[]
}

export async function getMarketByCity(
  state: string,
  citySlug: string,
  client?: ListingsClient,
): Promise<Market | null> {
  const { data, error } = await anon(client)
    .from('markets')
    .select('*')
    .eq('state', state.toUpperCase())
    .eq('city_slug', citySlug)
    .eq('active', true)
    .order('zip')
    .limit(1)
  if (error) fail('getMarketByCity', error)
  return ((data ?? [])[0] as Market | undefined) ?? null
}

/** The row of `public_cities` for a city that has at least one home, or null. */
export async function getPublicCity(
  state: string,
  citySlug: string,
  client?: ListingsClient,
): Promise<PublicCity | null> {
  const { data, error } = await anon(client)
    .from('public_cities')
    .select('*')
    .eq('state', state.toUpperCase())
    .eq('city_slug', citySlug)
    .limit(1)
  if (error) fail('getPublicCity', error)
  return ((data ?? [])[0] as PublicCity | undefined) ?? null
}

/** Every row of `public_cities`, in a stable order (state, city slug). */
export async function listPublicCities(client?: ListingsClient): Promise<PublicCity[]> {
  const db = anon(client)
  const out: PublicCity[] = []
  for (let from = 0; ; from += FETCH_PAGE) {
    const { data, error } = await db
      .from('public_cities')
      .select('*')
      .order('state', { ascending: true })
      .order('city_slug', { ascending: true })
      .range(from, from + FETCH_PAGE - 1)
    if (error) {
      if (error.code === 'PGRST103') break
      fail('listPublicCities', error)
    }
    const rows = (data ?? []) as PublicCity[]
    out.push(...rows)
    if (rows.length < FETCH_PAGE) break
  }
  return out
}

export async function getPropertyBySlug(
  state: string,
  citySlug: string,
  addressSlug: string,
  client?: ListingsClient,
): Promise<Property | null> {
  const { data, error } = await anon(client)
    .from('properties')
    .select('*')
    .eq('state', state.toUpperCase())
    .eq('city_slug', citySlug)
    .eq('address_slug', addressSlug)
    .limit(1)
  if (error) fail('getPropertyBySlug', error)
  return ((data ?? [])[0] as Property | undefined) ?? null
}

/** The home with this address key in this city, whatever its spelling (`Lane` and `Ln` share a key). Null when none. */
export async function getPropertyByKey(
  state: string,
  citySlug: string,
  key: string,
  client?: ListingsClient,
): Promise<Property | null> {
  const { data, error } = await anon(client)
    .from('properties')
    .select('*')
    .eq('state', state.toUpperCase())
    .eq('city_slug', citySlug)
    .eq('address_key', key)
    .limit(1)
  if (error) fail('getPropertyByKey', error)
  return ((data ?? [])[0] as Property | undefined) ?? null
}

export async function getPropertyById(id: string, client?: ListingsClient): Promise<Property | null> {
  if (!UUID.test(id)) return null
  const { data, error } = await anon(client).from('properties').select('*').eq('id', id).limit(1)
  if (error) fail('getPropertyById', error)
  return ((data ?? [])[0] as Property | undefined) ?? null
}

// ---------------------------------------------------------------------------
// Listings with photos
// ---------------------------------------------------------------------------

async function photosFor(
  fn: string,
  column: 'listing_id' | 'claim_id',
  ids: string[],
  client: ListingsClient,
): Promise<Map<string, ListingPhoto[]>> {
  const byParent = new Map<string, ListingPhoto[]>()
  if (ids.length === 0) return byParent
  const { data, error } = await client
    .from('listing_photos')
    .select('*')
    .in(column, ids)
    .order('sort', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) fail(fn, error)
  for (const photo of (data ?? []) as ListingPhoto[]) {
    const parent = photo[column]
    if (!parent) continue
    const list = byParent.get(parent) ?? []
    list.push(photo)
    byParent.set(parent, list)
  }
  return byParent
}

async function withPhotos(fn: string, rows: PublicListing[], client: ListingsClient): Promise<PublicListingDetail[]> {
  const photos = await photosFor(fn, 'listing_id', rows.map((row) => row.id), client)
  return rows.map((row) => ({ ...row, photos: photos.get(row.id) ?? [] }))
}

export async function getPublicListingsForProperty(
  propertyId: string,
  client?: ListingsClient,
): Promise<PublicListingDetail[]> {
  if (!UUID.test(propertyId)) return []
  const db = anon(client)
  const { data, error } = await db
    .from('public_listings')
    .select('*')
    .eq('property_id', propertyId)
    .order('published_at', { ascending: false })
    .order('id', { ascending: false })
  if (error) fail('getPublicListingsForProperty', error)
  return withPhotos('getPublicListingsForProperty', (data ?? []) as PublicListing[], db)
}

export async function getListingByShortId(
  shortId: string,
  client?: ListingsClient,
): Promise<PublicListingDetail | null> {
  const db = anon(client)
  const { data, error } = await db.from('public_listings').select('*').eq('short_id', shortId).limit(1)
  if (error) fail('getListingByShortId', error)
  const rows = await withPhotos('getListingByShortId', ((data ?? []) as PublicListing[]).slice(0, 1), db)
  return rows[0] ?? null
}

export async function getPropertyPageData(
  state: string,
  citySlug: string,
  addressSlug: string,
  client?: ListingsClient,
): Promise<PropertyPageData | null> {
  const db = anon(client)
  const property = await getPropertyBySlug(state, citySlug, addressSlug, db)
  if (!property) return null

  const [indexableResult, salesResult, listings, detailsResult] = await Promise.all([
    db.rpc('property_indexable', { p_property_id: property.id }),
    db
      .from('property_sales')
      .select('*')
      .eq('property_id', property.id)
      .order('sale_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
    getPublicListingsForProperty(property.id, db),
    db.from('property_owner_details').select('*').eq('property_id', property.id).eq('visible', true).limit(1),
  ])
  if (indexableResult.error) fail('getPropertyPageData', indexableResult.error)
  if (salesResult.error) fail('getPropertyPageData', salesResult.error)
  if (detailsResult.error) fail('getPropertyPageData', detailsResult.error)

  const details = ((detailsResult.data ?? [])[0] as OwnerDetails | undefined) ?? null
  let ownerDetails: PropertyPageData['ownerDetails'] = null
  if (details) {
    const photos = await photosFor('getPropertyPageData', 'claim_id', [details.claim_id], db)
    ownerDetails = { ...details, photos: photos.get(details.claim_id) ?? [] }
  }

  return { property, indexable: indexableResult.data === true, sales: (salesResult.data ?? []) as PropertySale[], listings, ownerDetails }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Applies the filters to a query on `public_listings`. Typed loosely: the builder type is deep. */
function applyFilters<Q extends { eq: Function; gte: Function; lte: Function; ilike: Function }>(
  query: Q,
  filters: SearchFilters,
): Q {
  let q: any = query
  if (filters.kind) q = q.eq('kind', filters.kind)
  if (filters.state) q = q.eq('state', filters.state.toUpperCase())
  if (filters.citySlug) q = q.eq('city_slug', filters.citySlug)
  if (filters.zip) q = q.eq('zip', filters.zip)
  if (filters.minPriceCents !== undefined) q = q.gte('price_cents', filters.minPriceCents)
  if (filters.maxPriceCents !== undefined) q = q.lte('price_cents', filters.maxPriceCents)
  if (filters.beds !== undefined) q = q.eq('beds', filters.beds)
  if (filters.minBeds !== undefined) q = q.gte('beds', filters.minBeds)
  if (filters.minBaths !== undefined) q = q.gte('baths', filters.minBaths)
  if (filters.q) {
    const text = neutralise(filters.q)
    if (text) q = q.ilike('address_line', `%${text}%`)
  }
  return q as Q
}

export async function searchListings(
  filters: SearchFilters,
  page?: PageRequest,
  client?: ListingsClient,
): Promise<Page<PublicListing>> {
  const { page: pageNumber, pageSize, from, to } = clampPage(page)
  let query: any = applyFilters(anon(client).from('public_listings').select('*', { count: 'exact' }), filters)
  switch (page?.sort ?? 'newest') {
    case 'price_asc':
      query = query.order('price_cents', { ascending: true }).order('published_at', { ascending: false })
      break
    case 'price_desc':
      query = query.order('price_cents', { ascending: false }).order('published_at', { ascending: false })
      break
    default:
      query = query.order('published_at', { ascending: false })
  }
  query = query.order('id', { ascending: true }).range(from, to)
  const { data, error, count } = (await query) as { data: unknown[] | null; error: PgError; count: number | null }
  if (error) {
    // A page past the end is not an error for the caller: it is an empty page.
    if (error.code === 'PGRST103') {
      return { rows: [], total: await countListings(filters, client), page: pageNumber, pageSize }
    }
    fail('searchListings', error)
  }
  return { rows: (data ?? []) as PublicListing[], total: count ?? 0, page: pageNumber, pageSize }
}

export async function countListings(filters: SearchFilters, client?: ListingsClient): Promise<number> {
  const query: any = applyFilters(anon(client).from('public_listings').select('id', { count: 'exact', head: true }), filters)
  const { error, count } = (await query) as { error: PgError; count: number | null }
  if (error) fail('countListings', error)
  return count ?? 0
}

export async function listingFacets(
  city: CityRef,
  client?: ListingsClient,
): Promise<{ kind: ListingKind; beds: number | null; price_cents: number }[]> {
  const db = anon(client)
  const out: { kind: ListingKind; beds: number | null; price_cents: number }[] = []
  for (let from = 0; ; from += FETCH_PAGE) {
    const { data, error } = await db
      .from('public_listings')
      .select('kind, beds, price_cents')
      .eq('state', city.state.toUpperCase())
      .eq('city_slug', city.citySlug)
      .order('id', { ascending: true })
      .range(from, from + FETCH_PAGE - 1)
    if (error) fail('listingFacets', error)
    const rows = (data ?? []) as { kind: ListingKind; beds: number | null; price_cents: number }[]
    out.push(...rows)
    if (rows.length < FETCH_PAGE) return out
  }
}

// ---------------------------------------------------------------------------
// Properties by city and by address
// ---------------------------------------------------------------------------

/** The city directory: homes from public records. Homes created by a post, claim or publish (`user`, `overture`) appear through their listings. */
export async function listProperties(
  city: CityRef,
  page?: PageRequest,
  client?: ListingsClient,
): Promise<Page<Property>> {
  const { page: pageNumber, pageSize, from, to } = clampPage(page)
  const { data, error, count } = await anon(client)
    .from('properties')
    .select('*', { count: 'exact' })
    .eq('state', city.state.toUpperCase())
    .eq('city_slug', city.citySlug)
    .not('source', 'in', `(${USER_PROPERTY_SOURCE},${OVERTURE_PROPERTY_SOURCE})`)
    .order('address_slug', { ascending: true })
    .range(from, to)
  if (error) {
    if (error.code === 'PGRST103') {
      return { rows: [], total: await countProperties(city, client), page: pageNumber, pageSize }
    }
    fail('listProperties', error)
  }
  return { rows: (data ?? []) as Property[], total: count ?? 0, page: pageNumber, pageSize }
}

export async function countProperties(city: CityRef, client?: ListingsClient): Promise<number> {
  const { error, count } = await anon(client)
    .from('properties')
    .select('id', { count: 'exact', head: true })
    .eq('state', city.state.toUpperCase())
    .eq('city_slug', city.citySlug)
    .not('source', 'in', `(${USER_PROPERTY_SOURCE},${OVERTURE_PROPERTY_SOURCE})`)
  if (error) fail('countProperties', error)
  return count ?? 0
}

export async function searchPropertiesByAddress(
  q: string,
  opts: { state?: string; citySlug?: string; limit?: number } = {},
  client?: ListingsClient,
): Promise<Property[]> {
  const text = neutralise(q)
  if (!text) return []
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(opts.limit ?? 10)))
  let query: any = anon(client).from('properties').select('*').ilike('address_line', `${text}%`)
  if (opts.state) query = query.eq('state', opts.state.toUpperCase())
  if (opts.citySlug) query = query.eq('city_slug', opts.citySlug)
  const { data, error } = (await query.order('address_slug', { ascending: true }).limit(limit)) as {
    data: unknown[] | null
    error: PgError
  }
  if (error) fail('searchPropertiesByAddress', error)
  return (data ?? []) as Property[]
}

// ---------------------------------------------------------------------------
// Sitemaps
// ---------------------------------------------------------------------------

export async function sitemapCounts(
  opts: { includeSample: boolean },
  client?: ListingsClient,
): Promise<{ withListing: number; withoutListing: number }> {
  const db = anon(client)
  const count = async (hasListing: boolean): Promise<number> => {
    let query: any = db
      .from('sitemap_properties')
      .select('id', { count: 'exact', head: true })
      .eq('has_listing', hasListing)
    if (!opts.includeSample) query = query.eq('is_sample', false)
    const { error, count: total } = (await query) as { error: PgError; count: number | null }
    if (error) fail('sitemapCounts', error)
    return total ?? 0
  }
  const [withListing, withoutListing] = await Promise.all([count(true), count(false)])
  return { withListing, withoutListing }
}

export async function sitemapEntries(
  opts: { hasListing: boolean; includeSample: boolean; offset: number; limit: number },
  client?: ListingsClient,
): Promise<{ state: string; city_slug: string; address_slug: string; lastmod: string }[]> {
  const db = anon(client)
  const out: { state: string; city_slug: string; address_slug: string; lastmod: string }[] = []
  const start = Math.max(0, Math.floor(opts.offset))
  const end = start + Math.max(0, Math.floor(opts.limit))
  for (let from = start; from < end; from += FETCH_PAGE) {
    const to = Math.min(from + FETCH_PAGE, end) - 1
    let query: any = db
      .from('sitemap_properties')
      .select('state, city_slug, address_slug, lastmod')
      .eq('has_listing', opts.hasListing)
    if (!opts.includeSample) query = query.eq('is_sample', false)
    const { data, error } = (await query.order('id', { ascending: true }).range(from, to)) as {
      data: { state: string; city_slug: string; address_slug: string; lastmod: string }[] | null
      error: PgError
    }
    if (error) {
      if (error.code === 'PGRST103') break
      fail('sitemapEntries', error)
    }
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < to - from + 1) break
  }
  return out
}
