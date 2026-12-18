'use client'
// The claim form for a home whose address has no page: the visitor types the address, the server
// finds or creates the home and the claim (createClaimTyped), then redirects to the owner's editor.
// A plain form post, so it works without JavaScript; with it, focus moves to the first field with an
// error after a failed submit. What was typed comes back in `result.values`.
import { useActionState, useEffect, useRef } from 'react'
import { AddressSuggest } from '@/components/listings/browse/AddressSuggest'
import { createClaimTyped } from '@/lib/listings/actions/claims'
import { LIMITS } from '@/lib/listings/config'
import type { FormState } from '@/lib/listings/types'

const initial: FormState = { ok: false }

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p className="ls-field-error" id={id}>
      {message}
    </p>
  ) : null
}

export function ClaimNewForm({ zip, address }: { zip: string; address: string }) {
  const [result, action, pending] = useActionState(createClaimTyped, initial)
  const form = useRef<HTMLFormElement>(null)
  const errors = result.errors ?? {}
  const value = (key: 'zip' | 'address_line' | 'unit', prefill: string): string => result.values?.[key] ?? prefill

  // After a failed submit, put focus on the first field with an error.
  useEffect(() => {
    if (result.ok || !result.errors) return
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [result])

  const bad = (key: string) => (errors[key] ? true : undefined)
  const described = (key: string, hint?: string) =>
    [hint, errors[key] ? `cn-${key}-error` : undefined].filter(Boolean).join(' ') || undefined

  return (
    <form ref={form} action={action} className="stack" noValidate>
      {result.message && !result.ok && (
        <p className="error" role="alert">
          {result.message}
        </p>
      )}
      <div className="field">
        <label htmlFor="cn-zip">ZIP code</label>
        <input
          id="cn-zip"
          name="zip"
          inputMode="numeric"
          maxLength={5}
          autoComplete="postal-code"
          required
          defaultValue={value('zip', zip)}
          aria-invalid={bad('zip')}
          aria-describedby={described('zip')}
        />
        <FieldError id="cn-zip-error" message={errors.zip} />
      </div>
      <div className="field">
        <label htmlFor="cn-address_line">Street address</label>
        <AddressSuggest
          id="cn-address_line"
          name="address_line"
          autoComplete="address-line1"
          maxLength={LIMITS.addressLine}
          required
          defaultValue={value('address_line', address)}
          aria-invalid={bad('address_line')}
          aria-describedby={described('address_line', 'cn-address_line-hint')}
          placeFrom={{ field: 'zip' }}
        />
        <span className="muted ls-hint" id="cn-address_line-hint">
          Start with the house number, like 7421 Quillfeather Way.
        </span>
        <FieldError id="cn-address_line-error" message={errors.address_line} />
      </div>
      <div className="field">
        <label htmlFor="cn-unit">Unit (optional)</label>
        <input
          id="cn-unit"
          name="unit"
          autoComplete="address-line2"
          maxLength={LIMITS.unitLabel}
          defaultValue={value('unit', '')}
          aria-invalid={bad('unit')}
          aria-describedby={described('unit')}
        />
        <FieldError id="cn-unit-error" message={errors.unit} />
      </div>
      <div className="actions">
        <button className="btn primary" type="submit" disabled={pending}>
          {pending ? 'Claiming…' : 'Claim this home'}
        </button>
      </div>
    </form>
  )
}
