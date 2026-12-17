// Reads for the claim flow and the owner's editor. Every function takes the signed-in user's own
// client, so row-level security decides what comes back: a user only ever sees their own claims,
// and their own details, whatever the claim's status.

import type { ListingsClient } from '../../supabase/service-core.ts'
import type { OwnerClaim, OwnerDetails, Property } from '../types.ts'

export type ClaimWithHome = OwnerClaim & { property: Property }

function fail(fn: string, error: { message: string }): never {
  throw new Error(`${fn} failed: ${error.message}`)
}

/** The user's claim on one home, or null. */
export async function getClaimForProperty(
  client: ListingsClient,
  propertyId: string,
  userId: string,
): Promise<OwnerClaim | null> {
  const { data, error } = await client
    .from('owner_claims')
    .select('*')
    .eq('property_id', propertyId)
    .eq('user_id', userId)
    .limit(1)
  if (error) fail('getClaimForProperty', error)
  return ((data ?? [])[0] as OwnerClaim | undefined) ?? null
}

/** The owner details saved on a claim, or null before the first save. */
export async function getOwnerDetails(client: ListingsClient, claimId: string): Promise<OwnerDetails | null> {
  const { data, error } = await client.from('property_owner_details').select('*').eq('claim_id', claimId).limit(1)
  if (error) fail('getOwnerDetails', error)
  return ((data ?? [])[0] as OwnerDetails | undefined) ?? null
}

/** Every claim of the user with its home, newest first. */
export async function listClaimsWithHomes(client: ListingsClient, userId: string): Promise<ClaimWithHome[]> {
  const { data, error } = await client
    .from('owner_claims')
    .select('*, property:properties(*)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) fail('listClaimsWithHomes', error)
  return ((data ?? []) as ClaimWithHome[]).filter((row) => row.property)
}

/** How many listings the user has posted (any status). */
export async function countOwnListings(client: ListingsClient, userId: string): Promise<number> {
  const { count, error } = await client
    .from('listings')
    .select('id', { count: 'exact', head: true })
    .eq('posted_by', userId)
  if (error) fail('countOwnListings', error)
  return count ?? 0
}

/**
 * A plain sentence for a database refusal. Raw database messages are never shown to a visitor.
 * `42501` permission or row-level security, `23505` unique, `23514` check or trigger rule,
 * `23503` missing parent.
 */
export function dbErrorMessage(error: { code?: string; message?: string } | null | undefined, fallback: string): string {
  switch (error?.code) {
    case '42501':
      return 'You do not have permission to do that.'
    case '23505':
      return 'That already exists.'
    case '23503':
      return 'We could not find the item this belongs to. Reload the page and try again.'
    case '23514':
      // The trigger messages we wrote are safe, short sentences; anything else gets the fallback.
      if (error?.message?.startsWith('At most 12 photos')) {
        return 'A home can have at most 12 photos. Remove one to add another.'
      }
      return fallback
    default:
      return fallback
  }
}
