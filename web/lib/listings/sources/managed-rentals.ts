// Rentals already managed in Isotara, offered for one-action publishing (scope item 3).
//
// Decision D3: Phase 1 reads a contract relation, `listings.managed_rentals`, which is a plain
// table. When Isotara's managed rentals live in Supabase, that relation is replaced by a view over
// the real tables with the SAME columns (DATA_MODEL.md section 1.10), and this file does not
// change. Row-level security limits an authenticated user to their own rows; the explicit
// `owner_user_id` filter below keeps this correct with the service-role client too.

import type { ListingsClient } from '../../supabase/service-core.ts'
import type { ManagedRental } from '../types.ts'

export interface ManagedRentalSource {
  listForOwner(userId: string): Promise<ManagedRental[]>
  get(userId: string, sourceRef: string): Promise<ManagedRental | null>
}

export function createSupabaseManagedRentalSource(client: ListingsClient): ManagedRentalSource {
  return {
    async listForOwner(userId) {
      const { data, error } = await client
        .from('managed_rentals')
        .select('*')
        .eq('owner_user_id', userId)
        .order('address_line', { ascending: true })
      if (error) throw new Error(`listForOwner failed: ${error.message}`)
      return (data ?? []) as ManagedRental[]
    },
    async get(userId, sourceRef) {
      const { data, error } = await client
        .from('managed_rentals')
        .select('*')
        .eq('owner_user_id', userId)
        .eq('source_ref', sourceRef)
        .maybeSingle()
      if (error) throw new Error(`get failed: ${error.message}`)
      return (data as ManagedRental | null) ?? null
    },
  }
}
