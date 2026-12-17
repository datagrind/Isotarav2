// Reads and shared helpers for posting and managing listings. Every function takes the signed-in
// user's own client, so row-level security decides what comes back and what is accepted. Nothing
// here is exported as a server action (this file is not 'use server').

import { LISTING_TTL_DAYS, LIMITS, MAX_USER_HOMES_PER_DAY } from '../config.ts'
import { formatDate, formatHomeSummary, formatMoney, formatStreet } from '../format.ts'
import { addressSlug } from '../slug.ts'
import type { ListingsClient } from '../../supabase/service-core.ts'
import type { Listing, ListingContact, ManagedRental, Market, Property } from '../types.ts'

export type ListingWithHome = Listing & { property: Property }

function fail(fn: string, error: { message: string }): never {
  throw new Error(`${fn} failed: ${error.message}`)
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Every listing the user posted, newest first, with its home. Any status. */
export async function listOwnListings(client: ListingsClient, userId: string): Promise<ListingWithHome[]> {
  const { data, error } = await client
    .from('listings')
    .select('*, property:properties(*)')
    .eq('posted_by', userId)
    .order('created_at', { ascending: false })
  if (error) fail('listOwnListings', error)
  return ((data ?? []) as ListingWithHome[]).filter((row) => row.property)
}

/** One of the user's own listings with its home, or null (also null for somebody else's). */
export async function getOwnListing(
  client: ListingsClient,
  userId: string,
  listingId: string,
): Promise<ListingWithHome | null> {
  const { data, error } = await client
    .from('listings')
    .select('*, property:properties(*)')
    .eq('id', listingId)
    .eq('posted_by', userId)
    .limit(1)
  if (error) fail('getOwnListing', error)
  const row = ((data ?? [])[0] as ListingWithHome | undefined) ?? null
  return row?.property ? row : null
}

/** The contact details of a listing. Only its poster can read them; the page never shows them to visitors. */
export async function getListingContact(client: ListingsClient, listingId: string): Promise<ListingContact | null> {
  const { data, error } = await client.from('listing_contacts').select('*').eq('listing_id', listingId).limit(1)
  if (error) fail('getListingContact', error)
  return ((data ?? [])[0] as ListingContact | undefined) ?? null
}

/** The active markets, cities in name order. */
export async function listActiveMarkets(client: ListingsClient): Promise<Market[]> {
  const { data, error } = await client.from('markets').select('*').eq('active', true).order('city')
  if (error) fail('listActiveMarkets', error)
  return (data ?? []) as Market[]
}

/** "Citrus Heights, CA", "A, CA and B, CA": the names of the live cities, for a sentence. */
export function marketsPhrase(markets: Market[]): string {
  const names = [...new Set(markets.map((market) => `${market.city}, ${market.state}`))]
  if (names.length === 0) return 'no city'
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type DisplayStatus = 'active' | 'paused' | 'closed' | 'expired'

/** What the poster sees: an active listing past its expiry is "Expired". */
export function displayStatus(listing: Pick<Listing, 'status' | 'expires_at'>, now: Date = new Date()): DisplayStatus {
  if (listing.status === 'active' && new Date(listing.expires_at).getTime() <= now.getTime()) return 'expired'
  return listing.status
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  closed: 'Closed',
  expired: 'Expired',
}

/** The new expiry for a renewal: now plus the listing lifetime. The database clamps anything longer. */
export function renewedExpiry(now: Date = new Date()): string {
  return new Date(now.getTime() + LISTING_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

// ---------------------------------------------------------------------------
// Readable database refusals
// ---------------------------------------------------------------------------

type DbError = { code?: string; message?: string } | null | undefined

/** A plain sentence for a refusal on a listing write. Raw database messages are never shown. */
export function listingErrorMessage(error: DbError, fallback: string): string {
  switch (error?.code) {
    case '42501':
      return 'You do not have permission to do that. Sign in again and try once more.'
    case '23505':
      return 'That already exists.'
    case '23503':
      return 'We could not find the home or listing this belongs to. Reload the page and try again.'
    case '23514':
      if (error?.message?.includes('at most 10 active listings')) {
        return 'You have 10 active listings, the most an account can have. Pause or close one first.'
      }
      if (error?.message?.includes('not in an active market')) {
        return 'Isotara Listings is not live in that ZIP code yet.'
      }
      if (error?.message?.includes('new addresses a day')) {
        return `You have added ${MAX_USER_HOMES_PER_DAY} new addresses in the last day, the most an account can add. Try again tomorrow.`
      }
      return fallback
    default:
      return fallback
  }
}

// ---------------------------------------------------------------------------
// Finding or creating the home (shared by posting and publishing)
// ---------------------------------------------------------------------------

export type HomeInput = { addressLine: string; unit: string | null; zip: string }

export type HomeResult =
  | { ok: true; property: Property }
  | { ok: false; field: 'address_line' | 'zip' | null; message: string }

async function selectHome(
  client: ListingsClient,
  market: Market,
  slug: string,
): Promise<{ property: Property | null; error: { message: string } | null }> {
  const { data, error } = await client
    .from('properties')
    .select('*')
    .eq('state', market.state)
    .eq('city_slug', market.city_slug)
    .eq('address_slug', slug)
    .limit(1)
  return { property: ((data ?? [])[0] as Property | undefined) ?? null, error }
}

/**
 * The home at an address. The market comes from the ZIP and must be active; the home is selected
 * by (state, city slug, address slug) and created through the user's own client when it does not
 * exist yet (the database trigger fills in city, state, slug and creator). A concurrent creation
 * of the same address is a unique violation: the home is selected again.
 */
export async function findOrCreateHome(client: ListingsClient, input: HomeInput): Promise<HomeResult> {
  const { data: markets, error: marketError } = await client.from('markets').select('*').eq('zip', input.zip).limit(1)
  if (marketError) return { ok: false, field: null, message: 'We could not check that ZIP code. Try again in a moment.' }
  const market = ((markets ?? [])[0] as Market | undefined) ?? null
  if (!market || !market.active) {
    const live = await listActiveMarkets(client).catch(() => [] as Market[])
    return {
      ok: false,
      field: 'zip',
      message: `Isotara Listings is not live in ${input.zip} yet. It is live in ${marketsPhrase(live)} for now.`,
    }
  }

  let slug: string
  try {
    slug = addressSlug(input.addressLine, input.unit)
  } catch {
    return {
      ok: false,
      field: 'address_line',
      message: 'We could not make a page address from that. Check the street address and unit.',
    }
  }

  const existing = await selectHome(client, market, slug)
  if (existing.error) return { ok: false, field: null, message: 'We could not look up that address. Try again in a moment.' }
  if (existing.property) return { ok: true, property: existing.property }

  const row: Record<string, unknown> = { zip: input.zip, address_line: input.addressLine, source: 'user' }
  if (input.unit) row.unit = input.unit
  const { data, error } = await client.from('properties').insert(row).select('*').single()
  if (!error && data) return { ok: true, property: data as Property }

  if (error?.code === '23505') {
    const again = await selectHome(client, market, slug)
    if (again.property) return { ok: true, property: again.property }
  }
  return {
    ok: false,
    field: error?.code === '23514' ? 'address_line' : null,
    message: listingErrorMessage(error, 'We could not add that address. Check it and try again.'),
  }
}

// ---------------------------------------------------------------------------
// Words for an auto-published rental: only what the rental record knows
// ---------------------------------------------------------------------------

/** "2 bedroom rental at 1 Demo Lane Unit A", "Studio rental at …", or "Rental at …" when beds are unknown. */
export function rentalTitle(rental: Pick<ManagedRental, 'beds' | 'address_line' | 'unit_label'>): string {
  const street = formatStreet({ address_line: rental.address_line, unit: rental.unit_label })
  const beds = rental.beds
  const lead =
    beds === null ? 'Rental' : beds === 0 ? 'Studio rental' : `${Number.isInteger(beds) ? beds : beds.toFixed(1)} bedroom rental`
  return `${lead} at ${street}`.slice(0, LIMITS.title)
}

/** A short plain description built only from the rental's known facts. */
export function rentalDescription(rental: ManagedRental): string {
  const street = formatStreet({ address_line: rental.address_line, unit: rental.unit_label })
  const parts = [`Rental at ${street}, ${rental.city}, ${rental.state} ${rental.zip}.`]
  const summary = formatHomeSummary(rental)
  if (summary) parts.push(`${summary}.`)
  parts.push(`Rent is ${formatMoney(rental.monthly_rent_cents)} a month.`)
  if (rental.available_on) parts.push(`Available ${formatDate(rental.available_on)}.`)
  parts.push('Published from the owner’s Isotara account.')
  return parts.join(' ').slice(0, LIMITS.description)
}
