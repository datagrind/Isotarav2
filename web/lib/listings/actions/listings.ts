'use server'
// Posting and managing listings. Everything runs as the signed-in user, so row-level security,
// the column grants and the listing triggers (60-day clamp, 10-active cap) decide what is allowed;
// the code here only validates for good messages and turns refusals into plain sentences.

import { redirect } from 'next/navigation'
import { createServerSupabase } from '../../supabase/server.ts'
import { requireUser } from '../../supabase/session.ts'
import { getListingContact, listingErrorMessage, renewedExpiry } from '../account/listings.ts'
import { discardHome, findOrCreateHome } from '../homes.ts'
import { homeDeps } from '../homes-server.ts'
import { revalidateHome } from '../revalidate.ts'
import { isUuid, newShortId } from '../slug.ts'
import type { FieldErrors, FormState, Listing, Property } from '../types.ts'
import { accountListingsPath, editListingPath, newListingPath, safeNext } from '../urls.ts'
import { formValues, validateAddress, validateContact, validateListing } from '../validation.ts'

type HomeRef = Pick<Property, 'state' | 'city_slug' | 'address_slug'>

const FAILED = 'We could not save your listing. Check the form and try again.'

/** The submitted text of every field, so a failed submit keeps what was typed. */
function echo(form: FormData): Record<string, string> {
  const raw = formValues(form)
  delete raw.listing_id
  return raw
}

export async function createListing(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(newListingPath)
  const raw = formValues(form)
  const values = echo(form)

  const address = validateAddress(raw)
  const listing = validateListing(raw)
  const contact = validateContact(raw)
  const errors: FieldErrors = {
    ...(address.ok ? {} : address.errors),
    ...(listing.ok ? {} : listing.errors),
    ...(contact.ok ? {} : contact.errors),
  }
  if (!address.ok || !listing.ok || !contact.ok) {
    return { ok: false, message: 'Fix the highlighted fields and try again.', errors, values }
  }

  const supabase = await createServerSupabase()
  // The post form may carry the place of the address it was prefilled from; the server checks it.
  const state = String(raw.state ?? '').trim()
  const citySlug = String(raw.city_slug ?? '').trim()
  const deps = homeDeps(user.id)
  const home = await findOrCreateHome(deps, {
    ...address.value,
    state: /^[A-Za-z]{2}$/.test(state) ? state : null,
    citySlug: /^[a-z0-9]+(-[a-z0-9]+)*$/.test(citySlug) ? citySlug : null,
  })
  if (!home.ok) {
    return home.field
      ? { ok: false, message: 'Fix the highlighted fields and try again.', errors: { [home.field]: home.message }, values }
      : { ok: false, message: home.message, values }
  }

  const fields = listing.value
  const insert = (shortId: string) =>
    supabase
      .from('listings')
      .insert({
        short_id: shortId,
        property_id: home.property.id,
        kind: fields.kind,
        status: 'active',
        price_cents: fields.priceCents,
        beds: fields.beds,
        baths: fields.baths,
        sqft: fields.sqft,
        unit_label: fields.unitLabel,
        title: fields.title,
        description: fields.description,
        available_on: fields.availableOn,
        posted_by: user.id,
        source: 'user',
        source_ref: null,
        expires_at: renewedExpiry(),
      })
      .select('*')
      .single()

  let shortId = newShortId()
  let result = await insert(shortId)
  if (result.error?.code === '23505') {
    // A short id collision is the only unique rule a user listing can break: draw another.
    shortId = newShortId()
    result = await insert(shortId)
  }
  if (result.error || !result.data) {
    await discardHome(deps, home)
    return { ok: false, message: listingErrorMessage(result.error, FAILED), values }
  }
  const created = result.data as Listing

  const { error: contactError } = await supabase.from('listing_contacts').insert({
    listing_id: created.id,
    name: contact.value.name,
    email: contact.value.email,
    phone: contact.value.phone,
  })
  if (contactError) {
    // No listing without a way to reach its poster.
    await supabase.from('listings').delete().eq('id', created.id)
    await discardHome(deps, home)
    return { ok: false, message: listingErrorMessage(contactError, FAILED), values }
  }

  await revalidateHome(home.property, [created.short_id])
  redirect(`${editListingPath(created.id)}?created=1`)
}

export async function updateListing(_prev: FormState, form: FormData): Promise<FormState> {
  const id = String(form.get('listing_id') ?? '')
  const values = echo(form)
  if (!isUuid(id)) return { ok: false, message: 'We could not find that listing. Reload the page and try again.', values }
  await requireUser(editListingPath(id))

  const raw = formValues(form)
  const listing = validateListing(raw)
  const contact = validateContact(raw)
  if (!listing.ok || !contact.ok) {
    return {
      ok: false,
      message: 'Fix the highlighted fields and try again.',
      errors: { ...(listing.ok ? {} : listing.errors), ...(contact.ok ? {} : contact.errors) },
      values,
    }
  }

  const supabase = await createServerSupabase()
  const fields = listing.value
  // Only columns the database lets an owner change. The address, owner and source are not among them.
  const { data, error } = await supabase
    .from('listings')
    .update({
      kind: fields.kind,
      price_cents: fields.priceCents,
      beds: fields.beds,
      baths: fields.baths,
      sqft: fields.sqft,
      unit_label: fields.unitLabel,
      title: fields.title,
      description: fields.description,
      available_on: fields.availableOn,
    })
    .eq('id', id)
    .select('*, property:properties(state, city_slug, address_slug)')
    .limit(1)
  if (error) return { ok: false, message: listingErrorMessage(error, FAILED), values }
  const row = ((data ?? [])[0] as (Listing & { property: HomeRef }) | undefined) ?? null
  if (!row) return { ok: false, message: 'We could not find that listing. It may belong to another account.', values }

  const existing = await getListingContact(supabase, id)
  const contactFields = { name: contact.value.name, email: contact.value.email, phone: contact.value.phone }
  const { error: contactError } = existing
    ? await supabase.from('listing_contacts').update(contactFields).eq('listing_id', id)
    : await supabase.from('listing_contacts').insert({ listing_id: id, ...contactFields })
  if (contactError) {
    return { ok: false, message: listingErrorMessage(contactError, 'Your listing was saved but the contact details were not. Try again.'), values }
  }

  await revalidateHome(row.property, [row.short_id])
  return { ok: true, message: 'Saved', values }
}

/** Where a small POST form sends the poster afterwards: the list unless the form names another page. */
function backTo(form: FormData): string {
  return safeNext(String(form.get('next') ?? ''), accountListingsPath)
}

function back(form: FormData, outcome: { notice: string } | { error: string }): never {
  const target = backTo(form)
  const [path, query = ''] = target.split('?')
  const params = new URLSearchParams(query)
  params.delete('notice')
  params.delete('error')
  for (const [key, value] of Object.entries(outcome)) params.set(key, value)
  redirect(`${path}?${params.toString()}`)
}

const STATUSES = ['active', 'paused', 'closed'] as const
type SettableStatus = (typeof STATUSES)[number]
const STATUS_NOTICE: Record<SettableStatus, string> = { active: 'resumed', paused: 'paused', closed: 'closed' }

export async function setListingStatus(form: FormData): Promise<void> {
  const id = String(form.get('listing_id') ?? '')
  const status = String(form.get('status') ?? '') as SettableStatus
  if (!isUuid(id) || !STATUSES.includes(status)) back(form, { error: 'invalid' })
  await requireUser(backTo(form))

  const supabase = await createServerSupabase()
  const patch: { status: SettableStatus; expires_at?: string } = { status }
  if (status === 'active') {
    // Resuming a listing that ran out of time would leave it hidden: give it a fresh 60 days.
    const { data } = await supabase.from('listings').select('expires_at').eq('id', id).limit(1)
    const expiry = (data ?? [])[0] as { expires_at: string } | undefined
    if (expiry && new Date(expiry.expires_at).getTime() <= Date.now()) patch.expires_at = renewedExpiry()
  }
  const { data, error } = await supabase
    .from('listings')
    .update(patch)
    .eq('id', id)
    .select('short_id, property:properties(state, city_slug, address_slug)')
    .limit(1)
  if (error) back(form, { error: error.code === '23514' ? 'cap' : 'failed' })
  const row = ((data ?? [])[0] as unknown as { short_id: string; property: HomeRef } | undefined) ?? null
  if (!row) back(form, { error: 'notfound' })

  await revalidateHome(row.property, [row.short_id])
  back(form, { notice: STATUS_NOTICE[status] })
}

export async function renewListing(form: FormData): Promise<void> {
  const id = String(form.get('listing_id') ?? '')
  if (!isUuid(id)) back(form, { error: 'invalid' })
  await requireUser(backTo(form))

  const supabase = await createServerSupabase()
  // Setting the expiry to now + 60 days is what renewing means; the database clamps anything longer.
  const { data, error } = await supabase
    .from('listings')
    .update({ expires_at: renewedExpiry() })
    .eq('id', id)
    .select('short_id, property:properties(state, city_slug, address_slug)')
    .limit(1)
  if (error) back(form, { error: error.code === '23514' ? 'cap' : 'failed' })
  const row = ((data ?? [])[0] as unknown as { short_id: string; property: HomeRef } | undefined) ?? null
  if (!row) back(form, { error: 'notfound' })

  await revalidateHome(row.property, [row.short_id])
  back(form, { notice: 'renewed' })
}
