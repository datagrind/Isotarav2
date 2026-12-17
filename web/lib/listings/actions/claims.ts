'use server'
// "Are you the owner?": create a claim, and save what the claimant knows about the home.
// Everything runs as the signed-in user, so row-level security applies. The service-role client is
// touched only inside the ownership verifier, and only when the local dev verifier is enabled.

import { createServerSupabase } from '../../supabase/server.ts'
import { createServiceClient } from '../../supabase/service.ts'
import { getUser } from '../../supabase/session.ts'
import { getClaimForProperty, getOwnerDetails, dbErrorMessage } from '../account/claims.ts'
import { getPropertyById } from '../queries.ts'
import { revalidateHome } from '../revalidate.ts'
import type { FormState, OwnerClaim, Property } from '../types.ts'
import { accountHomePath, claimPath, signInPath } from '../urls.ts'
import { isUuid } from '../slug.ts'
import { getOwnershipVerifier } from '../verification/ownership.ts'
import { formValues, validateOwnerDetails } from '../validation.ts'
import { redirect } from 'next/navigation'

function propertyIdOf(form: FormData): string {
  const value = form.get('property_id')
  return typeof value === 'string' && isUuid(value) ? value : ''
}

export async function createClaim(_prev: FormState, form: FormData): Promise<FormState> {
  const propertyId = propertyIdOf(form)
  if (!propertyId) return { ok: false, message: 'We could not find that home. Go back and try again.' }

  const user = await getUser()
  if (!user) redirect(signInPath(claimPath(propertyId)))
  const userId = user.id

  const property = await getPropertyById(propertyId)
  if (!property) return { ok: false, message: 'We could not find that home. Go back and try again.' }

  const supabase = await createServerSupabase()
  // Only the home and the user: the database sets the status to pending.
  const { data, error } = await supabase
    .from('owner_claims')
    .insert({ property_id: propertyId, user_id: userId })
    .select('*')
    .single()

  if (error && error.code !== '23505') {
    return { ok: false, message: dbErrorMessage(error, 'We could not record your claim. Try again in a moment.') }
  }

  // A unique violation means this user already claimed the home: success, nothing more to start.
  if (data) {
    try {
      const verifier = getOwnershipVerifier({ serviceClient: createServiceClient })
      const started = await verifier.start(data as OwnerClaim, property)
      if (started.status === 'verified') await revalidateHome(property)
    } catch {
      // The claim exists and stays pending; verification can be started again later.
    }
  }
  redirect(accountHomePath(propertyId))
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
