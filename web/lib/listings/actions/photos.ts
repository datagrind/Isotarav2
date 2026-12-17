'use server'
// Photo rows for the shared uploader (owner claims now, listings in the next task). The browser
// uploads the file to Storage itself; these actions record, relabel and remove the rows. User client
// only. The database is the real guard: row-level security, the `{user id}/` path rule and the
// 12-photo trigger all apply, and their refusals come back as plain sentences.

import { PHOTO_BUCKET, LIMITS, MAX_PHOTOS } from '../config.ts'
import { createServerSupabase } from '../../supabase/server.ts'
import { getUser } from '../../supabase/session.ts'
import { dbErrorMessage } from '../account/claims.ts'
import type { PhotoParent } from '../account/photos.ts'
import { revalidateHome } from '../revalidate.ts'
import { isUuid } from '../slug.ts'
import type { ListingPhoto } from '../types.ts'
import { validatePhotoCount } from '../validation.ts'

export type PhotoResult = { ok: true; photos: ListingPhoto[] } | { ok: false; message: string }
export type SimpleResult = { ok: true; photo?: ListingPhoto } | { ok: false; message: string }

export type NewPhoto = { storage_path: string; width: number; height: number; alt?: string }

const SIGNED_OUT = 'Sign in again to manage photos.'
const PATH = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.(jpg|png|webp)$/

function validParent(parent: PhotoParent): boolean {
  return (parent.type === 'claim' || parent.type === 'listing') && isUuid(parent.id)
}

/** After a change to a verified claim's photos or a listing's photos, refresh the public pages. */
async function refreshPublicPages(parent: PhotoParent): Promise<void> {
  try {
    const supabase = await createServerSupabase()
    if (parent.type === 'claim') {
      const { data } = await supabase
        .from('owner_claims')
        .select('status, property:properties(state, city_slug, address_slug)')
        .eq('id', parent.id)
        .limit(1)
      const row = (data ?? [])[0] as unknown as { status: string; property: { state: string; city_slug: string; address_slug: string } } | undefined
      if (row?.status === 'verified' && row.property) await revalidateHome(row.property)
    } else {
      const { data } = await supabase
        .from('listings')
        .select('short_id, property:properties(state, city_slug, address_slug)')
        .eq('id', parent.id)
        .limit(1)
      const row = (data ?? [])[0] as unknown as { short_id: string; property: { state: string; city_slug: string; address_slug: string } } | undefined
      if (row?.property) await revalidateHome(row.property, [row.short_id])
    }
  } catch {
    // The write succeeded; pages refresh on their hourly revalidation at worst.
  }
}

export async function recordPhotos(input: { parent: PhotoParent; photos: NewPhoto[] }): Promise<PhotoResult> {
  const user = await getUser()
  if (!user) return { ok: false, message: SIGNED_OUT }
  const { parent, photos } = input
  if (!validParent(parent) || !Array.isArray(photos) || photos.length === 0 || photos.length > MAX_PHOTOS) {
    return { ok: false, message: 'We could not save those photos. Reload the page and try again.' }
  }

  const supabase = await createServerSupabase()
  const paths = photos.map((photo) => photo?.storage_path)
  const discard = async () => {
    // The files were uploaded but the rows were refused: do not leave them behind.
    const own = paths.filter((path): path is string => typeof path === 'string' && path.startsWith(`${user.id}/`))
    if (own.length > 0) await supabase.storage.from(PHOTO_BUCKET).remove(own)
  }

  for (const photo of photos) {
    const match = typeof photo?.storage_path === 'string' ? PATH.exec(photo.storage_path) : null
    const sizeOk = Number.isInteger(photo?.width) && Number.isInteger(photo?.height) && photo.width > 0 && photo.height > 0 && photo.width <= 30000 && photo.height <= 30000
    if (!match || match[1] !== user.id || !sizeOk) {
      await discard()
      return { ok: false, message: 'We could not save those photos. Reload the page and try again.' }
    }
  }

  const column = parent.type === 'claim' ? 'claim_id' : 'listing_id'
  const { data: existing, error: readError } = await supabase
    .from('listing_photos')
    .select('sort')
    .eq(column, parent.id)
    .order('sort', { ascending: false })
  if (readError) {
    await discard()
    return { ok: false, message: dbErrorMessage(readError, 'We could not save those photos. Try again.') }
  }
  const tooMany = validatePhotoCount((existing ?? []).length, photos.length)
  if (tooMany) {
    await discard()
    return { ok: false, message: tooMany }
  }

  const start = ((existing ?? [])[0] as { sort: number } | undefined)?.sort ?? -1
  const rows = photos.map((photo, index) => ({
    [column]: parent.id,
    storage_path: photo.storage_path,
    width: photo.width,
    height: photo.height,
    alt: String(photo.alt ?? '').trim().slice(0, LIMITS.photoAlt),
    sort: start + 1 + index,
    uploaded_by: user.id,
  }))
  const { data, error } = await supabase.from('listing_photos').insert(rows).select('*')
  if (error) {
    await discard()
    return { ok: false, message: dbErrorMessage(error, 'We could not save those photos. Try again.') }
  }
  await refreshPublicPages(parent)
  const saved = ((data ?? []) as ListingPhoto[]).sort((a, b) => a.sort - b.sort)
  return { ok: true, photos: saved }
}

export async function removePhoto(photoId: string): Promise<SimpleResult> {
  const user = await getUser()
  if (!user) return { ok: false, message: SIGNED_OUT }
  if (!isUuid(photoId)) return { ok: false, message: 'We could not find that photo.' }

  const supabase = await createServerSupabase()
  // The row first: row-level security lets only its uploader delete it. Then the stored file.
  const { data, error } = await supabase.from('listing_photos').delete().eq('id', photoId).select('*')
  if (error) return { ok: false, message: dbErrorMessage(error, 'We could not remove that photo. Try again.') }
  const row = ((data ?? [])[0] as ListingPhoto | undefined) ?? null
  if (!row) return { ok: false, message: 'We could not find that photo. It may already be removed.' }

  await supabase.storage.from(PHOTO_BUCKET).remove([row.storage_path])
  await refreshPublicPages(
    row.claim_id ? { type: 'claim', id: row.claim_id } : { type: 'listing', id: row.listing_id as string },
  )
  return { ok: true }
}

export async function updatePhotoAlt(photoId: string, alt: string): Promise<SimpleResult> {
  const user = await getUser()
  if (!user) return { ok: false, message: SIGNED_OUT }
  if (!isUuid(photoId)) return { ok: false, message: 'We could not find that photo.' }
  const text = String(alt ?? '').replace(/\s+/g, ' ').trim()
  if (text.length > LIMITS.photoAlt) {
    return { ok: false, message: `Shorten the description to ${LIMITS.photoAlt} characters or fewer.` }
  }

  const supabase = await createServerSupabase()
  // Only `alt` is sent: the database lets an uploader change alt and sort, nothing else.
  const { data, error } = await supabase.from('listing_photos').update({ alt: text }).eq('id', photoId).select('*')
  if (error) return { ok: false, message: dbErrorMessage(error, 'We could not save that description. Try again.') }
  const row = ((data ?? [])[0] as ListingPhoto | undefined) ?? null
  if (!row) return { ok: false, message: 'We could not find that photo.' }
  await refreshPublicPages(
    row.claim_id ? { type: 'claim', id: row.claim_id } : { type: 'listing', id: row.listing_id as string },
  )
  return { ok: true, photo: row }
}
