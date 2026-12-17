'use client'
// The one-button claim form. Posts to createClaim, which redirects to the owner's editor.
import { useActionState } from 'react'
import { createClaim } from '@/lib/listings/actions/claims'
import type { FormState } from '@/lib/listings/types'

const initial: FormState = { ok: false }

export function ClaimForm({ propertyId }: { propertyId: string }) {
  const [state, action, pending] = useActionState(createClaim, initial)
  return (
    <form action={action} className="stack">
      <input type="hidden" name="property_id" value={propertyId} />
      {state.message && !state.ok && (
        <p className="error" role="alert">
          {state.message}
        </p>
      )}
      <div className="actions">
        <button className="btn primary" type="submit" disabled={pending}>
          {pending ? 'Claiming…' : 'Yes, claim this home'}
        </button>
      </div>
    </form>
  )
}
