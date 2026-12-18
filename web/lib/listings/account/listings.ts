// Reads and shared helpers for posting and managing listings. Every function takes the signed-in
// user's own client, so row-level security decides what comes back and what is accepted. Nothing
// here is exported as a server action (this file is not 'use server').

import { LISTING_TTL_DAYS, LIMITS, MAX_USER_HOMES_PER_DAY } from '../config.ts'
import { formatDate, formatHomeSummary, formatMoney, formatStreet } from '../format.ts'
import type { ListingsClient } from '../../supabase/service-core.ts'
import type { Listing, ListingContact, ManagedRental, Property } from '../types.ts'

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
      if (error?.message?.includes('new addresses a day')) {
        return `You have added ${MAX_USER_HOMES_PER_DAY} new addresses in the last day, the most an account can add. Try again tomorrow.`
      }
      return fallback
    default:
      return fallback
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
