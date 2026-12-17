'use client'
// What an owner adds about their home. Posts to saveOwnerDetails; works without JavaScript.
// Values come back after a failed save, and after a good one the saved values stay in the fields.
import { useActionState } from 'react'
import { saveOwnerDetails } from '@/lib/listings/actions/claims'
import { LIMITS } from '@/lib/listings/config'
import type { FormState } from '@/lib/listings/types'

export type OwnerDetailsInitial = {
  description: string
  beds: number | null
  baths: number | null
  sqft: number | null
  features: string[]
}

const initial: FormState = { ok: false }

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p className="ls-field-error" id={id}>
      {message}
    </p>
  ) : null
}

export function OwnerDetailsForm({ propertyId, saved }: { propertyId: string; saved: OwnerDetailsInitial }) {
  const [state, action, pending] = useActionState(saveOwnerDetails, initial)
  const errors = state.errors ?? {}
  const values = state.values
  const text = (key: keyof OwnerDetailsInitial): string => {
    if (values) return values[key] ?? ''
    const value = saved[key]
    return Array.isArray(value) ? value.join('\n') : value === null ? '' : String(value)
  }
  // One summary for assistive technology, as in the listing form. The per-field messages stay quiet.
  const summary = Object.keys(errors).length > 0 ? 'Fix the highlighted fields and try again.' : !state.ok ? state.message : undefined
  const bad = (key: string) => (errors[key] ? true : undefined)
  const described = (key: string) => (errors[key] ? `od-${key}-error` : undefined)

  return (
    <form action={action} className="stack" aria-labelledby="od-title">
      <h2 id="od-title">Details about your home</h2>
      <input type="hidden" name="property_id" value={propertyId} />
      {summary && (
        <p className="error" role="alert">
          {summary}
        </p>
      )}
      <div className="field">
        <label htmlFor="od-description">Description</label>
        <textarea
          id="od-description"
          name="description"
          rows={5}
          maxLength={LIMITS.description}
          defaultValue={text('description')}
          aria-invalid={bad('description')}
          aria-describedby={described('description')}
        />
        <FieldError id="od-description-error" message={errors.description} />
      </div>
      <div className="fields ls-fields-3">
        <div className="field">
          <label htmlFor="od-beds">Bedrooms</label>
          <input
            id="od-beds"
            name="beds"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={text('beds')}
            aria-invalid={bad('beds')}
            aria-describedby={described('beds')}
          />
          <FieldError id="od-beds-error" message={errors.beds} />
        </div>
        <div className="field">
          <label htmlFor="od-baths">Bathrooms</label>
          <input
            id="od-baths"
            name="baths"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={text('baths')}
            aria-invalid={bad('baths')}
            aria-describedby={described('baths')}
          />
          <FieldError id="od-baths-error" message={errors.baths} />
        </div>
        <div className="field">
          <label htmlFor="od-sqft">Living area (sq ft)</label>
          <input
            id="od-sqft"
            name="sqft"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={text('sqft')}
            aria-invalid={bad('sqft')}
            aria-describedby={described('sqft')}
          />
          <FieldError id="od-sqft-error" message={errors.sqft} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="od-features">Features</label>
        <textarea
          id="od-features"
          name="features"
          rows={4}
          defaultValue={text('features')}
          aria-invalid={bad('features')}
          aria-describedby={['od-features-hint', described('features')].filter(Boolean).join(' ')}
        />
        <span className="muted" id="od-features-hint">
          One per line, up to {LIMITS.features}. For example: Updated kitchen
        </span>
        <FieldError id="od-features-error" message={errors.features} />
      </div>
      <div className="actions">
        <button className="btn primary" type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save details'}
        </button>
        <p className="ls-saved" role="status">
          {state.ok ? state.message : ''}
        </p>
      </div>
    </form>
  )
}
