'use client'
// The claim form for an address that has no home row yet. Posts to createClaimAt, which creates the
// home and the claim, then redirects to the owner's editor. Asks for the ZIP only when the address
// record has none.
import { useActionState } from 'react'
import { createClaimAt } from '@/lib/listings/actions/claims'
import type { FormState } from '@/lib/listings/types'

const initial: FormState = { ok: false }

export function ClaimAtForm({
  state,
  city,
  address,
  needsZip,
}: {
  state: string
  city: string
  address: string
  needsZip: boolean
}) {
  const [result, action, pending] = useActionState(createClaimAt, initial)
  const zipError = result.errors?.zip
  return (
    <form action={action} className="stack">
      <input type="hidden" name="state" value={state} />
      <input type="hidden" name="city" value={city} />
      <input type="hidden" name="address" value={address} />
      {result.message && !result.ok && (
        <p className="error" role="alert">
          {result.message}
        </p>
      )}
      {needsZip && (
        <div className="field">
          <label htmlFor="claim-zip">ZIP code</label>
          <input
            id="claim-zip"
            name="zip"
            inputMode="numeric"
            pattern="[0-9]{5}"
            maxLength={5}
            autoComplete="postal-code"
            required
            defaultValue={result.values?.zip ?? ''}
            aria-invalid={zipError ? true : undefined}
            aria-describedby={zipError ? 'claim-zip-hint claim-zip-error' : 'claim-zip-hint'}
          />
          <span className="muted ls-hint" id="claim-zip-hint">
            The address record has no ZIP code. Enter it to continue.
          </span>
          {zipError && (
            <p className="ls-field-error" id="claim-zip-error">
              {zipError}
            </p>
          )}
        </div>
      )}
      <div className="actions">
        <button className="btn primary" type="submit" disabled={pending}>
          {pending ? 'Claiming…' : 'Yes, claim this home'}
        </button>
      </div>
    </form>
  )
}
