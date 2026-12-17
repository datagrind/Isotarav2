// Trust layer extension point.
//
// The later "Isotara verification layer" plugs in HERE, and nowhere else. It is not built in
// Phase 1. To add it, write a `ListingTrustProvider` and return it from `getTrustProvider()`.
//
// What a provider receives: one listing (the full row or the public view row) and its property.
// What it returns: zero or more `TrustBadge`s ({ id, label, description }), for example
// "Ownership verified" or "Managed by Isotara". It must be read-only and must not expose private
// data (contact details, claimant identity) in a label or description: badges are public.
//
// The listing panel on the property and share pages already renders whatever badges
// `getTrustProvider().badges(...)` returns, and nothing when the list is empty, so wiring a real
// provider needs no change there. Listing cards (search, browse) do not show badges yet.

import type { Listing, Property, PublicListing, TrustBadge } from '../types.ts'

export interface ListingTrustProvider {
  badges(listing: Listing | PublicListing, property: Property): Promise<TrustBadge[]>
}

/** Phase 1: no badges for anyone. */
export const noTrustProvider: ListingTrustProvider = {
  async badges() {
    return []
  },
}

export function getTrustProvider(): ListingTrustProvider {
  return noTrustProvider
}
