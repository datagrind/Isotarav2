// Server-side form validation. Every validator RETURNS errors (never throws) so a server action can
// hand them straight back to the form. Field names, in the raw input and in the errors, are the
// snake_case form field names. Messages follow the house style of the legacy app: short, plain,
// specific sentences ("Enter a title.", "Shorten the description to 5000 characters or fewer.").
//
// Every validator trims input, strips control characters and collapses runs of whitespace in
// single-line fields. The only exception is a password, which is checked as typed.

import { LIMITS, MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_MIME, PRICE_CENTS_MAX } from './config.ts'
import { formatMoney } from './format.ts'
import type { FieldErrors, ListingKind } from './types.ts'

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors }

/** Raw submitted values, keyed by form field name. */
export type RawForm = Record<string, unknown>

export type SignUpInput = { name: string; email: string; password: string }
export type SignInInput = { email: string; password: string }
export type AddressInput = { addressLine: string; unit: string | null; zip: string }
export type ListingInput = {
  kind: ListingKind
  priceCents: number
  beds: number | null
  baths: number | null
  sqft: number | null
  unitLabel: string | null
  title: string
  description: string
  availableOn: string | null
}
export type ContactInput = { name: string; email: string | null; phone: string | null }
export type OwnerDetailsInput = {
  description: string
  beds: number | null
  baths: number | null
  sqft: number | null
  features: string[]
}

/** Largest bedroom or bathroom count accepted from a form. */
const COUNT_MAX = 20
const SQFT_MIN = 50
const SQFT_MAX = 100_000
/** Rent above this per month, or a sale price under the other, is almost certainly a typing slip. */
const RENT_CHECK_ABOVE_CENTS = 10_000_000
const SALE_CHECK_BELOW_CENTS = 100_000
export const PASSWORD_MIN = 8

// ---------------------------------------------------------------------------
// Low-level helpers
// ---------------------------------------------------------------------------

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** One line: control characters become spaces, whitespace runs collapse, ends are trimmed. */
function cleanLine(value: string): string {
  return value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
}

/** Paragraphs: keeps line breaks, collapses spaces inside a line, allows at most one blank line in a row. */
function cleanBlock(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export type TextOptions = {
  /** Minimum length after cleaning. 0 (default) makes the field optional. */
  min?: number
  max: number
  /** Keep line breaks (descriptions). */
  multiline?: boolean
}

/** Reads one text field. `label` is how the field is named in a message: "a title", "the description". */
export function readText(
  value: unknown,
  label: string,
  options: TextOptions,
): { ok: true; value: string } | { ok: false; error: string } {
  const text = options.multiline ? cleanBlock(asString(value)) : cleanLine(asString(value))
  const min = options.min ?? 0
  if (text.length === 0 && min > 0) return { ok: false, error: `Enter ${label}.` }
  if (text.length < min) return { ok: false, error: `Use at least ${min} characters for ${label}.` }
  if (text.length > options.max) {
    return { ok: false, error: `Shorten ${label} to ${options.max} characters or fewer.` }
  }
  return { ok: true, value: text }
}

/** `2150`, `2,150`, `$2,150.50` → whole cents. Rejects negatives, more than two decimals and anything else. */
export function parseDollarsToCents(input: string): number | null {
  const match = /^\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(cleanLine(asString(input)))
  if (!match) return null
  const whole = Number(match[1].replace(/,/g, ''))
  const cents = whole * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

/** A whole number, thousands separators allowed. Null when it is anything else. */
function parseWholeNumber(input: string): number | null {
  const text = cleanLine(asString(input))
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(text)) return null
  const value = Number(text.replace(/,/g, ''))
  return Number.isSafeInteger(value) ? value : null
}

/** Bedrooms: a whole number from 0 to 20. */
export function parseCount(input: string): number | null {
  const text = cleanLine(asString(input))
  if (!/^\d{1,2}$/.test(text)) return null
  const value = Number(text)
  return value <= COUNT_MAX ? value : null
}

/** Bathrooms: 0 to 20 in steps of 0.5. */
export function parseHalfSteps(input: string): number | null {
  const text = cleanLine(asString(input))
  if (!/^\d{1,2}(?:\.\d)?$/.test(text)) return null
  const value = Number(text)
  return value <= COUNT_MAX && Number.isInteger(value * 2) ? value : null
}

/** `YYYY-MM-DD` that is a real calendar date. Returns the same string, or null. */
export function parseIsoDate(input: string): string | null {
  const text = cleanLine(asString(input))
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (year < 1000) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return real ? text : null
}

/** Trimmed, lower case, simple `a@b.c` shape, at most `LIMITS.contactEmail` characters. Null when unusable. */
export function normaliseEmail(input: string): string | null {
  const email = cleanLine(asString(input)).toLowerCase()
  if (email.length === 0 || email.length > LIMITS.contactEmail) return null
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ? email : null
}

/** A US number in any common punctuation, with an optional leading 1, as `(916) 555-0100`. Null otherwise. */
export function normalisePhone(input: string): string | null {
  const text = cleanLine(asString(input))
  if (!/^\+?[\d\s().-]+$/.test(text)) return null
  let digits = text.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  else if (text.startsWith('+') && digits.length !== 11) return null
  if (digits.length !== 10) return null
  // North American numbering: area code and exchange never start with 0 or 1.
  if (!/^[2-9]\d\d[2-9]\d\d\d{4}$/.test(digits)) return null
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}

/** The string entries of a submitted form (files are skipped). The last value of a repeated name wins. */
export function formValues(form: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

// ---------------------------------------------------------------------------
// Field readers shared by the validators
// ---------------------------------------------------------------------------

function finish<T>(errors: FieldErrors, build: () => T): Validated<T> {
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: build() }
}

function text(errors: FieldErrors, raw: RawForm, field: string, label: string, options: TextOptions): string {
  const result = readText(raw[field], label, options)
  if (!result.ok) {
    errors[field] = result.error
    return ''
  }
  return result.value
}

function email(errors: FieldErrors, raw: RawForm, field: string): string {
  const value = cleanLine(asString(raw[field]))
  if (!value) {
    errors[field] = 'Enter an email address.'
    return ''
  }
  const normalised = normaliseEmail(value)
  if (!normalised) {
    errors[field] = 'Enter a valid email address.'
    return ''
  }
  return normalised
}

/** An optional field: empty is null; anything else must parse. */
function optional<T>(
  errors: FieldErrors,
  raw: RawForm,
  field: string,
  parse: (input: string) => T | null,
  message: string,
): T | null {
  const value = cleanLine(asString(raw[field]))
  if (!value) return null
  const parsed = parse(value)
  if (parsed === null) errors[field] = message
  return parsed
}

function sqftOf(input: string): number | null {
  const value = parseWholeNumber(input)
  return value !== null && value >= SQFT_MIN && value <= SQFT_MAX ? value : null
}

const BEDS_MESSAGE = `Enter bedrooms as a whole number from 0 to ${COUNT_MAX}. Use 0 for a studio.`
const BATHS_MESSAGE = `Enter bathrooms from 0 to ${COUNT_MAX}, in steps of 0.5, like 1.5.`
const SQFT_MESSAGE = `Enter square feet as a whole number from ${SQFT_MIN} to ${SQFT_MAX.toLocaleString('en-US')}.`

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

export function validateSignUp(raw: RawForm): Validated<SignUpInput> {
  const errors: FieldErrors = {}
  const name = text(errors, raw, 'name', 'your name', { min: 1, max: 100 })
  const address = email(errors, raw, 'email')
  // Passwords are checked exactly as typed: trimming or cleaning would change what the person chose.
  const password = asString(raw.password)
  if (!password) errors.password = 'Enter a password.'
  else if (password.length < PASSWORD_MIN) errors.password = `Use at least ${PASSWORD_MIN} characters for the password.`
  return finish(errors, () => ({ name, email: address, password }))
}

export function validateSignIn(raw: RawForm): Validated<SignInInput> {
  const errors: FieldErrors = {}
  const address = email(errors, raw, 'email')
  const password = asString(raw.password)
  if (!password) errors.password = 'Enter your password.'
  return finish(errors, () => ({ email: address, password }))
}

export function validateAddress(raw: RawForm): Validated<AddressInput> {
  const errors: FieldErrors = {}
  const addressLine = text(errors, raw, 'address_line', 'the street address', { min: 3, max: LIMITS.addressLine })
  if (addressLine && !/^\d+/.test(addressLine)) {
    errors.address_line = 'Start the street address with the house number, like 7421 Quillfeather Way.'
  }
  const unit = text(errors, raw, 'unit', 'the unit', { max: LIMITS.unitLabel })
  const zip = cleanLine(asString(raw.zip))
  if (!zip) errors.zip = 'Enter a ZIP code.'
  else if (!/^\d{5}$/.test(zip)) errors.zip = 'Enter a 5-digit ZIP code.'
  return finish(errors, () => ({ addressLine, unit: unit || null, zip }))
}

export function validateListing(raw: RawForm): Validated<ListingInput> {
  const errors: FieldErrors = {}
  const kindText = cleanLine(asString(raw.kind))
  const kind: ListingKind | null = kindText === 'rent' || kindText === 'sale' ? kindText : null
  if (!kind) errors.kind = 'Choose rent or sale.'

  let priceCents = 0
  const priceText = cleanLine(asString(raw.price))
  if (!priceText) errors.price = 'Enter a price.'
  else {
    const parsed = parseDollarsToCents(priceText)
    if (parsed === null) errors.price = 'Enter the price in dollars, like 2,150 or 489000. No negative numbers or extra symbols.'
    else if (parsed < 1) errors.price = 'Enter a price above $0.'
    else if (parsed > PRICE_CENTS_MAX) errors.price = 'Enter a price below $1 billion.'
    else if (kind === 'rent' && parsed > RENT_CHECK_ABOVE_CENTS) {
      errors.price = `Check the price: ${formatMoney(parsed)} a month is more than $100,000.`
    } else if (kind === 'sale' && parsed < SALE_CHECK_BELOW_CENTS) {
      errors.price = `Check the price: ${formatMoney(parsed)} is under $1,000 for a home for sale.`
    } else priceCents = parsed
  }

  const beds = optional(errors, raw, 'beds', parseCount, BEDS_MESSAGE)
  const baths = optional(errors, raw, 'baths', parseHalfSteps, BATHS_MESSAGE)
  const sqft = optional(errors, raw, 'sqft', sqftOf, SQFT_MESSAGE)
  const unitLabel = text(errors, raw, 'unit_label', 'the unit', { max: LIMITS.unitLabel })
  const title = text(errors, raw, 'title', 'a title', { min: 1, max: LIMITS.title })
  const description = text(errors, raw, 'description', 'a description', { min: 1, max: LIMITS.description, multiline: true })
  const availableOn = optional(errors, raw, 'available_on', parseIsoDate, 'Enter the date as YYYY-MM-DD, like 2027-02-01.')

  return finish(errors, () => ({
    kind: kind as ListingKind,
    priceCents,
    beds,
    baths,
    sqft,
    unitLabel: unitLabel || null,
    title,
    description,
    availableOn,
  }))
}

export function validateContact(raw: RawForm): Validated<ContactInput> {
  const errors: FieldErrors = {}
  const name = text(errors, raw, 'contact_name', 'a contact name', { min: 1, max: LIMITS.contactName })
  const emailText = cleanLine(asString(raw.contact_email))
  const phoneText = cleanLine(asString(raw.contact_phone))
  let address: string | null = null
  let phone: string | null = null
  if (emailText) {
    address = normaliseEmail(emailText)
    if (!address) errors.contact_email = 'Enter a valid email address.'
  }
  if (phoneText) {
    phone = normalisePhone(phoneText)
    if (!phone) errors.contact_phone = 'Enter a US phone number, like (916) 555-0100.'
  }
  if (!emailText && !phoneText) errors.contact_email = 'Enter an email address or a phone number so people can reach you.'
  return finish(errors, () => ({ name, email: address, phone }))
}

/** Splits a newline- or comma-separated field into trimmed, de-duplicated (case-insensitive) features. */
function readFeatures(errors: FieldErrors, value: unknown): string[] {
  const seen = new Set<string>()
  const features: string[] = []
  for (const piece of asString(value).split(/[\n,]/)) {
    const feature = cleanLine(piece)
    if (!feature) continue
    const key = feature.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    features.push(feature)
  }
  const tooLong = features.find((feature) => feature.length > LIMITS.featureLength)
  if (tooLong) {
    errors.features = `Shorten each feature to ${LIMITS.featureLength} characters or fewer: "${tooLong.slice(0, 20)}…" is too long.`
  } else if (features.length > LIMITS.features) {
    errors.features = `Use ${LIMITS.features} features or fewer.`
  }
  return features
}

export function validateOwnerDetails(raw: RawForm): Validated<OwnerDetailsInput> {
  const errors: FieldErrors = {}
  const description = text(errors, raw, 'description', 'the description', { max: LIMITS.description, multiline: true })
  const beds = optional(errors, raw, 'beds', parseCount, BEDS_MESSAGE)
  const baths = optional(errors, raw, 'baths', parseHalfSteps, BATHS_MESSAGE)
  const sqft = optional(errors, raw, 'sqft', sqftOf, SQFT_MESSAGE)
  const features = readFeatures(errors, raw.features)
  return finish(errors, () => ({ description, beds, baths, sqft, features }))
}

/** Checks an upload's declared type and size. Returns a message, or null when it is acceptable. */
export function validatePhotoMeta(file: { type: string; size: number }): string | null {
  if (!PHOTO_MIME.includes(file.type)) return 'Use a JPEG, PNG or WebP photo.'
  if (!Number.isFinite(file.size) || file.size <= 0) return 'That photo is empty. Choose another file.'
  if (file.size > MAX_PHOTO_BYTES) return `Use a photo under ${Math.round(MAX_PHOTO_BYTES / (1024 * 1024))} MB.`
  return null
}

/** Checks that adding `adding` photos to `existing` ones stays within `MAX_PHOTOS`. Message or null. */
export function validatePhotoCount(existing: number, adding: number): string | null {
  if (existing + adding <= MAX_PHOTOS) return null
  const room = Math.max(0, MAX_PHOTOS - existing)
  return room === 0
    ? `This listing already has ${MAX_PHOTOS} photos, the most allowed. Remove one to add another.`
    : `Add ${room} photo${room === 1 ? '' : 's'} or fewer: a listing can have ${MAX_PHOTOS} photos.`
}
