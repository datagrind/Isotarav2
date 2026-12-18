'use server'
// "Are you the owner?": create a claim, and save what the claimant knows about the home.
// Everything runs as the signed-in user, so row-level security applies. The service-role client is
// touched in two places only: inside the ownership verifier (only when the local dev verifier is
// enabled) and inside findOrCreateHome, which creates the home of an address that has no row yet.

import { findAddress } from '../addresses/index.ts'
import type { AddressHit } from '../addresses/index.ts'
import { createServerSupabase } from '../../supabase/server.ts'
import { createServiceClient } from '../../supabase/service.ts'
import { getUser } from '../../supabase/session.ts'
import { getClaimForProperty, getOwnerDetails, dbErrorMessage } from '../account/claims.ts'
import { discardHome, findOrCreateHome } from '../homes.ts'
import type { HomeDeps } from '../homes.ts'
import { homeDeps } from '../homes-server.ts'
import { getPropertyById } from '../queries.ts'
import { revalidateHome } from '../revalidate.ts'
import type { FormState, OwnerClaim, Property } from '../types.ts'
import { accountHomePath, claimAtPath, claimNewPath, claimPath, signInPath } from '../urls.ts'
import { isUuid } from '../slug.ts'
import { getOwnershipVerifier } from '../verification/ownership.ts'
import { formValues, validateAddress, validateOwnerDetails } from '../validation.ts'
import { redirect } from 'next/navigation'

function propertyIdOf(form: FormData): string {
  const value = form.get('property_id')
  return typeof value === 'string' && isUuid(value) ? value : ''
}

/**
 * Records the signed-in user's claim on a home and starts verification. The claim goes through the
 * user's own client, so row-level security applies. `homeCreated` is true when this request made the
 * home row: the cached bare page of that address must then be replaced, whatever the claim's status.
 */
async function claimHome(
  userId: string,
  home: { property: Property; created: boolean },
  deps: HomeDeps | null,
): Promise<FormState> {
  const { property, created: homeCreated } = home
  const supabase = await createServerSupabase()
  // Only the home and the user: the database sets the status to pending.
  const { data, error } = await supabase
    .from('owner_claims')
    .insert({ property_id: property.id, user_id: userId })
    .select('*')
    .single()

  if (error && error.code !== '23505') {
    if (deps) await discardHome(deps, home)
    return { ok: false, message: dbErrorMessage(error, 'We could not record your claim. Try again in a moment.') }
  }

  // A unique violation means this user already claimed the home: success, nothing more to start.
  let revalidated = false
  if (data) {
    try {
      const verifier = getOwnershipVerifier({ serviceClient: createServiceClient })
      const started = await verifier.start(data as OwnerClaim, property)
      if (started.status === 'verified') {
        await revalidateHome(property)
        revalidated = true
      }
    } catch {
      // The claim exists and stays pending; verification can be started again later.
    }
  }
  if (homeCreated && !revalidated) await revalidateHome(property)
  redirect(accountHomePath(property.id))
}

export async function createClaim(_prev: FormState, form: FormData): Promise<FormState> {
  const propertyId = propertyIdOf(form)
  if (!propertyId) return { ok: false, message: 'We could not find that home. Go back and try again.' }

  const user = await getUser()
  if (!user) redirect(signInPath(claimPath(propertyId)))

  const property = await getPropertyById(propertyId)
  if (!property) return { ok: false, message: 'We could not find that home. Go back and try again.' }

  return claimHome(user.id, { property, created: false }, null)
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** "Are you the owner?" for an address that has no home row yet: the server creates the home, then the claim. */
export async function createClaimAt(_prev: FormState, form: FormData): Promise<FormState> {
  const state = String(form.get('state') ?? '')
  const city = String(form.get('city') ?? '')
  const address = String(form.get('address') ?? '')
  const notFound: FormState = { ok: false, message: 'We could not find that address. Go back and try again.' }
  if (!/^[a-z]{2}$/.test(state) || !SLUG.test(city) || !SLUG.test(address)) return notFound

  const user = await getUser()
  if (!user) redirect(signInPath(claimAtPath({ state, city_slug: city, address_slug: address })))

  let hit: AddressHit | null
  try {
    hit = await findAddress(state, city, address)
  } catch {
    return { ok: false, message: 'We could not look up that address. Try again in a moment.' }
  }
  if (!hit) return notFound

  let zip = hit.zip
  if (!zip) {
    zip = String(form.get('zip') ?? '').trim()
    if (!/^\d{5}$/.test(zip)) return { ok: false, errors: { zip: 'Enter the 5-digit ZIP code.' }, values: { zip } }
  }

  const deps = homeDeps(user.id)
  const home = await findOrCreateHome(deps, {
    addressLine: hit.addressLine,
    unit: null,
    zip,
    state: hit.state,
    citySlug: hit.citySlug,
  })
  if (!home.ok) {
    return home.field === 'zip'
      ? { ok: false, errors: { zip: home.message }, values: { zip } }
      : { ok: false, message: home.message, values: { zip } }
  }
  return claimHome(user.id, home, deps)
}

/** "Claim a home by its address": the address is typed; the server finds or creates the home, then the claim. */
export async function createClaimTyped(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formValues(form)
  const values = { zip: raw.zip ?? '', address_line: raw.address_line ?? '', unit: raw.unit ?? '' }

  const user = await getUser()
  if (!user) redirect(signInPath(claimNewPath({ zip: values.zip.trim(), address: values.address_line.trim() })))

  const address = validateAddress(raw)
  if (!address.ok) return { ok: false, message: 'Fix the highlighted fields and try again.', errors: address.errors, values }

  const deps = homeDeps(user.id)
  const home = await findOrCreateHome(deps, { ...address.value })
  if (!home.ok) {
    return home.field
      ? { ok: false, message: 'Fix the highlighted fields and try again.', errors: { [home.field]: home.message }, values }
      : { ok: false, message: home.message, values }
  }
  return claimHome(user.id, home, deps)
}

const FEATURE_ECHO = ['description', 'beds', 'baths', 'sqft', 'features'] as const

export async function saveOwnerDetails(_prev: FormState, form: FormData): Promise<FormState> {
  const propertyId = propertyIdOf(form)
  const raw = formValues(form)
  const values = Object.fromEntries(FEATURE_ECHO.map((key) => [key, raw[key] ?? '']))
  if (!propertyId) return { ok: false, message: 'We could not find that home. Reload the page and try again.', values }

  const user = await getUser()
  if (!user) redirect(signInPath(accountHomePath(propertyId)))
  const userId = user.id

  const checked = validateOwnerDetails(raw)
  if (!checked.ok) return { ok: false, errors: checked.errors, values }

  const supabase = await createServerSupabase()
  const claim = await getClaimForProperty(supabase, propertyId, userId)
  if (!claim) return { ok: false, message: 'Claim this home before adding details.', values }

  const fields = checked.value
  const existing = await getOwnerDetails(supabase, claim.id)
  const failure = (error: { code?: string; message?: string }): FormState => ({
    ok: false,
    message: dbErrorMessage(error, 'We could not save your details. Check them and try again.'),
    values,
  })

  if (existing) {
    const { error } = await supabase.from('property_owner_details').update(fields).eq('claim_id', claim.id)
    if (error) return failure(error)
  } else {
    // visible and property_id are derived by the database from the claim.
    const { error } = await supabase.from('property_owner_details').insert({ claim_id: claim.id, ...fields })
    if (error) return failure(error)
  }

  if (claim.status === 'verified') {
    const property: Property | null = await getPropertyById(propertyId)
    if (property) await revalidateHome(property)
  }
  return { ok: true, message: 'Saved', values }
}
