'use client'
// The listing form, for posting (create) and for editing. Posts to a server action, so it works
// without JavaScript; with it, the price label follows Rent / Sale and focus moves to the first
// field with an error. Values come back after a failed submit.
import { useActionState, useEffect, useRef, useState } from 'react'
import { createListing, updateListing } from '@/lib/listings/actions/listings'
import { LIMITS } from '@/lib/listings/config'
import type { FormState, ListingKind } from '@/lib/listings/types'

export type ListingFormValues = {
  address_line: string
  unit: string
  zip: string
  kind: ListingKind
  price: string
  beds: string
  baths: string
  sqft: string
  unit_label: string
  title: string
  description: string
  available_on: string
  contact_name: string
  contact_email: string
  contact_phone: string
}

export const EMPTY_LISTING_VALUES: ListingFormValues = {
  address_line: '',
  unit: '',
  zip: '',
  kind: 'rent',
  price: '',
  beds: '',
  baths: '',
  sqft: '',
  unit_label: '',
  title: '',
  description: '',
  available_on: '',
  contact_name: '',
  contact_email: '',
  contact_phone: '',
}

const initialState: FormState = { ok: false }

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p className="ls-field-error" id={id}>
      {message}
    </p>
  ) : null
}

type Props =
  | {
      mode: 'create'
      initial?: ListingFormValues
      /** The place of an address the form was prefilled from ("List this home"); the server checks it. */
      place?: { state: string; citySlug: string }
    }
  | {
      mode: 'edit'
      initial: ListingFormValues
      listingId: string
      /** The fixed address, shown as text. */
      addressText: string
      /** A listing published from Isotara stays a rental. */
      rentOnly?: boolean
    }

export function ListingForm(props: Props) {
  const edit = props.mode === 'edit'
  const [state, action, pending] = useActionState(edit ? updateListing : createListing, initialState)
  const base = props.initial ?? EMPTY_LISTING_VALUES
  const errors = state.errors ?? {}
  const value = (key: keyof ListingFormValues): string => state.values?.[key] ?? base[key]
  const submittedKind = state.values?.kind
  const [kind, setKind] = useState<ListingKind>(submittedKind === 'sale' || submittedKind === 'rent' ? submittedKind : base.kind)
  const form = useRef<HTMLFormElement>(null)

  // After a failed submit, put focus on the first field with an error.
  useEffect(() => {
    if (state.ok || !state.errors) return
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [state])

  const bad = (key: string) => (errors[key] ? true : undefined)
  const described = (key: string, hint?: string) =>
    [hint, errors[key] ? `lf-${key}-error` : undefined].filter(Boolean).join(' ') || undefined
  const rentOnly = edit && props.rentOnly
  const priceLabel = kind === 'rent' ? 'Monthly rent' : 'Asking price'

  return (
    <form ref={form} action={action} className="stack ls-listing-form" noValidate aria-labelledby="lf-heading">
      <h2 id="lf-heading" className="ls-sr-only">
        {edit ? 'Edit your listing' : 'Your listing'}
      </h2>
      {edit && <input type="hidden" name="listing_id" value={props.listingId} />}

      {state.message && !state.ok && (
        <p className="error" role="alert">
          {state.message}
        </p>
      )}

      <fieldset className="ls-fieldset">
        <legend>The home</legend>
        {edit ? (
          <p className="ls-fixed-address">
            <strong>{props.addressText}</strong>
            <span className="muted">The address cannot be changed. Post a new listing for a different home.</span>
          </p>
        ) : (
          <>
            <div className="field">
              <label htmlFor="lf-address_line">Street address</label>
              <input
                id="lf-address_line"
                name="address_line"
                autoComplete="address-line1"
                maxLength={LIMITS.addressLine}
                required
                defaultValue={value('address_line')}
                aria-invalid={bad('address_line')}
                aria-describedby={described('address_line', 'lf-address_line-hint')}
              />
              <span className="muted ls-hint" id="lf-address_line-hint">
                Start with the house number, like 7421 Quillfeather Way.
              </span>
              <FieldError id="lf-address_line-error" message={errors.address_line} />
            </div>
            <div className="fields">
              <div className="field">
                <label htmlFor="lf-unit">Unit (optional)</label>
                <input
                  id="lf-unit"
                  name="unit"
                  autoComplete="address-line2"
                  maxLength={LIMITS.unitLabel}
                  defaultValue={value('unit')}
                  aria-invalid={bad('unit')}
                  aria-describedby={described('unit')}
                />
                <FieldError id="lf-unit-error" message={errors.unit} />
              </div>
              <div className="field">
                <label htmlFor="lf-zip">ZIP code</label>
                <input
                  id="lf-zip"
                  name="zip"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={5}
                  required
                  defaultValue={value('zip')}
                  aria-invalid={bad('zip')}
                  aria-describedby={described('zip')}
                />
                <FieldError id="lf-zip-error" message={errors.zip} />
              </div>
            </div>
            {props.place && (
              <>
                <input type="hidden" name="state" value={props.place.state} />
                <input type="hidden" name="city_slug" value={props.place.citySlug} />
              </>
            )}
          </>
        )}
      </fieldset>

      <fieldset className="ls-fieldset">
        <legend>The listing</legend>
        <div className="field">
          <span id="lf-kind-label">Rent or sale</span>
          {rentOnly ? (
            <>
              <input type="hidden" name="kind" value="rent" />
              <p className="muted">For rent. Published from Isotara, so it stays a rental.</p>
            </>
          ) : (
            <div className="ls-switch" role="radiogroup" aria-labelledby="lf-kind-label">
              <label>
                <input type="radio" name="kind" value="rent" checked={kind === 'rent'} onChange={() => setKind('rent')} />
                For rent
              </label>
              <label>
                <input type="radio" name="kind" value="sale" checked={kind === 'sale'} onChange={() => setKind('sale')} />
                For sale
              </label>
            </div>
          )}
          <FieldError id="lf-kind-error" message={errors.kind} />
        </div>

        <div className="fields">
          <div className="field">
            <label htmlFor="lf-price">{priceLabel} ($)</label>
            <input
              id="lf-price"
              name="price"
              inputMode="decimal"
              autoComplete="off"
              required
              defaultValue={value('price')}
              aria-invalid={bad('price')}
              aria-describedby={described('price', 'lf-price-hint')}
            />
            <span className="muted ls-hint" id="lf-price-hint">
              In dollars, like 2,150 for a rental or 489,000 for a sale.
            </span>
            <FieldError id="lf-price-error" message={errors.price} />
          </div>
          <div className="field">
            <label htmlFor="lf-available_on">Available on (optional)</label>
            <input
              id="lf-available_on"
              name="available_on"
              type="date"
              defaultValue={value('available_on')}
              aria-invalid={bad('available_on')}
              aria-describedby={described('available_on')}
            />
            <FieldError id="lf-available_on-error" message={errors.available_on} />
          </div>
        </div>

        <div className="fields ls-fields-3">
          <div className="field">
            <label htmlFor="lf-beds">Bedrooms</label>
            <input
              id="lf-beds"
              name="beds"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={value('beds')}
              aria-invalid={bad('beds')}
              aria-describedby={described('beds')}
            />
            <FieldError id="lf-beds-error" message={errors.beds} />
          </div>
          <div className="field">
            <label htmlFor="lf-baths">Bathrooms</label>
            <input
              id="lf-baths"
              name="baths"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={value('baths')}
              aria-invalid={bad('baths')}
              aria-describedby={described('baths')}
            />
            <FieldError id="lf-baths-error" message={errors.baths} />
          </div>
          <div className="field">
            <label htmlFor="lf-sqft">Living area (sq ft)</label>
            <input
              id="lf-sqft"
              name="sqft"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={value('sqft')}
              aria-invalid={bad('sqft')}
              aria-describedby={described('sqft')}
            />
            <FieldError id="lf-sqft-error" message={errors.sqft} />
          </div>
        </div>
        <p className="muted ls-hint">Leave bedrooms, bathrooms or living area blank to use the public record for this home.</p>

        <div className="field">
          <label htmlFor="lf-unit_label">Unit label (optional)</label>
          <input
            id="lf-unit_label"
            name="unit_label"
            autoComplete="off"
            maxLength={LIMITS.unitLabel}
            defaultValue={value('unit_label')}
            aria-invalid={bad('unit_label')}
            aria-describedby={described('unit_label')}
          />
          <FieldError id="lf-unit_label-error" message={errors.unit_label} />
        </div>

        <div className="field">
          <label htmlFor="lf-title">Title</label>
          <input
            id="lf-title"
            name="title"
            autoComplete="off"
            maxLength={LIMITS.title}
            required
            defaultValue={value('title')}
            aria-invalid={bad('title')}
            aria-describedby={described('title')}
          />
          <FieldError id="lf-title-error" message={errors.title} />
        </div>
        <div className="field">
          <label htmlFor="lf-description">Description</label>
          <textarea
            id="lf-description"
            name="description"
            rows={7}
            maxLength={LIMITS.description}
            required
            defaultValue={value('description')}
            aria-invalid={bad('description')}
            aria-describedby={described('description')}
          />
          <FieldError id="lf-description-error" message={errors.description} />
        </div>
      </fieldset>

      <fieldset className="ls-fieldset">
        <legend>Your contact details</legend>
        <p className="muted ls-hint">Contact details are shown only when a visitor asks for them. They never appear in the page itself.</p>
        <div className="field">
          <label htmlFor="lf-contact_name">Name</label>
          <input
            id="lf-contact_name"
            name="contact_name"
            autoComplete="name"
            maxLength={LIMITS.contactName}
            required
            defaultValue={value('contact_name')}
            aria-invalid={bad('contact_name')}
            aria-describedby={described('contact_name')}
          />
          <FieldError id="lf-contact_name-error" message={errors.contact_name} />
        </div>
        <div className="fields">
          <div className="field">
            <label htmlFor="lf-contact_email">Email</label>
            <input
              id="lf-contact_email"
              name="contact_email"
              type="email"
              autoComplete="email"
              maxLength={LIMITS.contactEmail}
              defaultValue={value('contact_email')}
              aria-invalid={bad('contact_email')}
              aria-describedby={described('contact_email')}
            />
            <FieldError id="lf-contact_email-error" message={errors.contact_email} />
          </div>
          <div className="field">
            <label htmlFor="lf-contact_phone">Phone</label>
            <input
              id="lf-contact_phone"
              name="contact_phone"
              type="tel"
              autoComplete="tel"
              maxLength={LIMITS.contactPhone}
              defaultValue={value('contact_phone')}
              aria-invalid={bad('contact_phone')}
              aria-describedby={described('contact_phone')}
            />
            <FieldError id="lf-contact_phone-error" message={errors.contact_phone} />
          </div>
        </div>
        <p className="muted ls-hint">Give an email, a phone number, or both.</p>
      </fieldset>

      <div className="actions">
        <button className="btn primary" type="submit" disabled={pending}>
          {pending ? 'Saving…' : edit ? 'Save changes' : 'Post listing'}
        </button>
        <p className="ls-saved" role="status">
          {state.ok ? state.message : ''}
        </p>
      </div>
    </form>
  )
}
