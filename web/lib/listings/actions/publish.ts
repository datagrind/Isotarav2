'use server'
// One-action publishing of a rental that is already managed in Isotara. Runs as the signed-in
// user: the database accepts an `isotara` listing only for a managed rental the caller owns, on
// the home at that rental's address, so a forged request for somebody else's rental creates nothing.

import { redirect } from 'next/navigation'
import { createServerSupabase } from '../../supabase/server.ts'
import { requireUser } from '../../supabase/session.ts'
import {
  listingErrorMessage,
  rentalDescription,
  rentalTitle,
  renewedExpiry,
} from '../account/listings.ts'
import { discardHome, findOrCreateHome } from '../homes.ts'
import { homeDeps } from '../homes-server.ts'
import { revalidateHome } from '../revalidate.ts'
import { newShortId, slugify } from '../slug.ts'
import { createSupabaseManagedRentalSource } from '../sources/managed-rentals.ts'
import type { Listing, ManagedRental, Property } from '../types.ts'
import { isotaraPublishPath } from '../urls.ts'

function done(outcome: { notice: string } | { error: string }): never {
  const params = new URLSearchParams(outcome)
  redirect(`${isotaraPublishPath}?${params.toString()}`)
}

function sourceRefOf(form: FormData): string {
  const value = form.get('source_ref')
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : ''
}

type Client = Awaited<ReturnType<typeof createServerSupabase>>

async function findIsotaraListing(client: Client, userId: string, sourceRef: string): Promise<Listing | null> {
  const { data, error } = await client
    .from('listings')
    .select('*')
    .eq('posted_by', userId)
    .eq('source', 'isotara')
    .eq('source_ref', sourceRef)
    .limit(1)
  if (error) throw new Error(`findIsotaraListing failed: ${error.message}`)
  return ((data ?? [])[0] as Listing | undefined) ?? null
}

/** The facts of the rental that stay in step with the Isotara record every time it is published. */
function currentFacts(rental: ManagedRental) {
  return {
    price_cents: rental.monthly_rent_cents,
    beds: rental.beds,
    baths: rental.baths,
    sqft: rental.sqft,
    available_on: rental.available_on,
  }
}

export async function publishManagedRental(form: FormData): Promise<void> {
  const user = await requireUser(isotaraPublishPath)
  const sourceRef = sourceRefOf(form)
  if (!sourceRef) done({ error: 'notfound' })

  const supabase = await createServerSupabase()
  // The source filters on the owner and row-level security does too: only the caller's own rentals.
  const rental = await createSupabaseManagedRentalSource(supabase).get(user.id, sourceRef)
  if (!rental) done({ error: 'notfound' })

  const deps = homeDeps(user.id)
  const home = await findOrCreateHome(deps, {
    addressLine: rental.address_line.trim(),
    unit: rental.unit_label?.trim() || null,
    zip: rental.zip,
    state: rental.state,
    citySlug: slugify(rental.city),
  })
  if (!home.ok) done({ error: 'home' })
  const property: Property = home.property
  // A failure from here on removes the home again when this request made it (and nothing uses it).
  const fail = async (error: string): Promise<never> => {
    await discardHome(deps, home)
    return done({ error })
  }

  let listing = await findIsotaraListing(supabase, user.id, sourceRef)
  let created = false

  const reactivate = async (existing: Listing) => {
    const { data, error } = await supabase
      .from('listings')
      .update({ status: 'active', expires_at: renewedExpiry(), ...currentFacts(rental) })
      .eq('id', existing.id)
      .select('*')
      .single()
    return { listing: (data as Listing | null) ?? null, error }
  }

  if (listing) {
    const result = await reactivate(listing)
    if (result.error || !result.listing) return fail(result.error?.code === '23514' ? 'cap' : 'failed')
    listing = result.listing
  } else {
    const insert = (shortId: string) =>
      supabase
        .from('listings')
        .insert({
          short_id: shortId,
          property_id: property.id,
          kind: 'rent',
          status: 'active',
          unit_label: rental.unit_label,
          title: rentalTitle(rental),
          description: rentalDescription(rental),
          posted_by: user.id,
          source: 'isotara',
          source_ref: sourceRef,
          expires_at: renewedExpiry(),
          ...currentFacts(rental),
        })
        .select('*')
        .single()

    let result = await insert(newShortId())
    let raced: Listing | null = null
    if (result.error?.code === '23505') {
      // Either two clicks raced (the listing now exists) or the short id collided.
      raced = await findIsotaraListing(supabase, user.id, sourceRef)
      if (raced) {
        const again = await reactivate(raced)
        if (again.error || !again.listing) return fail('failed')
        raced = again.listing
      } else {
        result = await insert(newShortId())
      }
    }
    if (raced) {
      listing = raced
    } else {
      if (result.error || !result.data) {
        const message = listingErrorMessage(result.error, '')
        return fail(message.startsWith('You have 10') ? 'cap' : 'failed')
      }
      listing = result.data as Listing
      created = true
    }
  }

  // A way to reach the poster: their name and account email, only when none is on file yet.
  const { data: existing } = await supabase.from('listing_contacts').select('listing_id').eq('listing_id', listing.id).limit(1)
  if (!existing || existing.length === 0) {
    const name = (user.name ?? user.email?.split('@')[0] ?? '').slice(0, 100)
    const { error } = name && user.email
      ? await supabase.from('listing_contacts').insert({ listing_id: listing.id, name, email: user.email, phone: null })
      : { error: { code: 'none', message: 'no account email' } }
    if (error) {
      if (created) await supabase.from('listings').delete().eq('id', listing.id)
      return fail('contact')
    }
  }

  await revalidateHome(property, [listing.short_id])
  done({ notice: 'published' })
}

export async function unpublishManagedRental(form: FormData): Promise<void> {
  const user = await requireUser(isotaraPublishPath)
  const sourceRef = sourceRefOf(form)
  if (!sourceRef) done({ error: 'notfound' })

  const supabase = await createServerSupabase()
  const listing = await findIsotaraListing(supabase, user.id, sourceRef)
  if (!listing) done({ error: 'notfound' })

  const { data, error } = await supabase
    .from('listings')
    .update({ status: 'closed' })
    .eq('id', listing.id)
    .select('short_id, property:properties(state, city_slug, address_slug)')
    .limit(1)
  const row = ((data ?? [])[0] as unknown as { short_id: string; property: Pick<Property, 'state' | 'city_slug' | 'address_slug'> } | undefined) ?? null
  if (error || !row) done({ error: 'failed' })

  await revalidateHome(row.property, [row.short_id])
  done({ notice: 'unpublished' })
}
