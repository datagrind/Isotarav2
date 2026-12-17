// Ownership verification for "Are you the owner?" claims. Interface and two stand-ins only.
//
// WHERE THE REAL IMPLEMENTATION GOES. The planned method is a mailed postcard: Isotara mails a
// one-time code to the property's address, and the claimant types it in. When that is built, add
// `lib/listings/verification/postcard.ts` exporting an `OwnershipVerifier` with `id: 'postcard'`
// and return it from `getOwnershipVerifier` instead of `postcardStubVerifier`. It must:
//   - `start`: create and store a single-use code (store only a hash), hand the property's
//     address to the mailing provider, and return `{ status: 'pending', method: 'postcard', message }`.
//     It needs the property address, never an owner name: owner of record is not stored (D7).
//   - `confirm`: compare the submitted code against the stored hash in constant time, enforce an
//     expiry and an attempt limit, and on success mark the claim `verified` with the service-role
//     client. A database trigger then makes the owner's details public.
// None of that exists yet. The stub below sends nothing, generates no code and checks no code.

import type { ListingsClient } from '../../supabase/service-core.ts'
import { devAutoVerify } from '../config.ts'
import type { OwnerClaim, Property } from '../types.ts'

export type OwnershipStart =
  | { status: 'pending'; method: 'postcard'; message: string }
  | { status: 'verified'; method: 'dev-auto' }

export interface OwnershipVerifier {
  id: string
  start(claim: OwnerClaim, property: Property): Promise<OwnershipStart>
  confirm(claim: OwnerClaim, code: string): Promise<{ ok: boolean; reason?: string }>
}

/** Phase 1 verifier: records that a postcard is planned and verifies nothing. */
export const postcardStubVerifier: OwnershipVerifier = {
  id: 'postcard-stub',
  async start() {
    return {
      status: 'pending',
      method: 'postcard',
      message:
        'Thanks. Your claim is recorded. Verification by mailed postcard is planned; until it is available your details stay private.',
    }
  },
  async confirm() {
    return { ok: false, reason: 'Postcard verification is not available yet.' }
  },
}

/**
 * Local testing only: verifies a claim at once with the service-role client. `getOwnershipVerifier`
 * hands this out only when `devAutoVerify()` is true (env flag AND a local Supabase URL).
 */
export function createDevAutoVerifier(client: ListingsClient, now: () => Date = () => new Date()): OwnershipVerifier {
  return {
    id: 'dev-auto',
    async start(claim) {
      const { error } = await client
        .from('owner_claims')
        .update({ status: 'verified', method: 'dev-auto', verified_at: now().toISOString() })
        .eq('id', claim.id)
      if (error) throw new Error(`Could not verify claim ${claim.id}: ${error.message}`)
      return { status: 'verified', method: 'dev-auto' }
    },
    async confirm() {
      return { ok: true }
    },
  }
}

export function getOwnershipVerifier(deps: { serviceClient: () => ListingsClient }): OwnershipVerifier {
  return devAutoVerify() ? createDevAutoVerifier(deps.serviceClient()) : postcardStubVerifier
}
