// Reads of photo rows for the shared uploader. Pass the signed-in user's own client: the rows of a
// pending claim are private, and row-level security returns them only to their uploader.

import type { ListingsClient } from '../../supabase/service-core.ts'
import type { ListingPhoto } from '../types.ts'

export type PhotoParent = { type: 'listing' | 'claim'; id: string }

export async function listPhotos(client: ListingsClient, parent: PhotoParent): Promise<ListingPhoto[]> {
  const column = parent.type === 'claim' ? 'claim_id' : 'listing_id'
  const { data, error } = await client
    .from('listing_photos')
    .select('*')
    .eq(column, parent.id)
    .order('sort', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw new Error(`listPhotos failed: ${error.message}`)
  return (data ?? []) as ListingPhoto[]
}
