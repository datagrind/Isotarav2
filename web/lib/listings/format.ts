// Display formatting. Pure functions; safe on the server, in the browser and in Node.
// Money is integer US cents. Dates are shown in Pacific time.

import { TIME_ZONE } from './config.ts'
import type { ListingKind, PropertyType } from './types.ts'

/** `$2,150` for whole dollars, `$2,150.50` otherwise. Same rule as the workspace's `money()`. */
export function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 ? 2 : 0,
  })
}

/** `$2,150/mo` for a rental, `$489,000` for a sale. */
export function formatPrice(cents: number, kind: ListingKind): string {
  return kind === 'rent' ? `${formatMoney(cents)}/mo` : formatMoney(cents)
}

export function kindLabel(kind: ListingKind): string {
  return kind === 'rent' ? 'For rent' : 'For sale'
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** `Studio`, `1 bed`, `3 beds`. Null when unknown. */
export function formatBeds(beds: number | null | undefined): string | null {
  if (beds === null || beds === undefined) return null
  if (beds === 0) return 'Studio'
  return `${trimNumber(beds)} ${beds === 1 ? 'bed' : 'beds'}`
}

/** `1 bath`, `2.5 baths`. Null when unknown. */
export function formatBaths(baths: number | null | undefined): string | null {
  if (baths === null || baths === undefined) return null
  return `${trimNumber(baths)} ${baths === 1 ? 'bath' : 'baths'}`
}

/** `1,480 sq ft`. Null when unknown. */
export function formatSqft(sqft: number | null | undefined): string | null {
  if (sqft === null || sqft === undefined) return null
  return `${sqft.toLocaleString('en-US')} sq ft`
}

/** `3 beds · 2 baths · 1,480 sq ft`, leaving out whatever is unknown. Empty string if all are. */
export function formatHomeSummary(home: {
  beds?: number | null
  baths?: number | null
  sqft?: number | null
}): string {
  return [formatBeds(home.beds), formatBaths(home.baths), formatSqft(home.sqft)].filter(Boolean).join(' · ')
}

const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
  single_family: 'Single-family home',
  condo: 'Condo',
  townhouse: 'Townhouse',
  multi_family: 'Multi-family home',
  manufactured: 'Manufactured home',
  land: 'Land',
  other: 'Home',
}

export function propertyTypeLabel(type: PropertyType): string {
  return PROPERTY_TYPE_LABEL[type]
}

/** `7421 Quillfeather Way Unit B` */
export function formatStreet(home: { address_line: string; unit?: string | null }): string {
  return home.unit ? `${home.address_line} ${home.unit}` : home.address_line
}

/**
 * The county as shown: null when unknown. Homes a person added (`user`, `overture`) hold the full
 * name (`Sacramento County`, `Acadia Parish`); a public-records import holds the bare name
 * (`Sacramento`), which gets ` County` unless it already ends in County, Parish or Borough.
 */
export function countyLabel(home: { county: string | null; source: string }): string | null {
  const name = home.county?.trim()
  if (!name) return null
  if (home.source === 'user' || home.source === 'overture') return name
  return /(County|Parish|Borough)$/.test(name) ? name : `${name} County`
}

/** `Citrus Heights, CA 95610` */
export function formatCityLine(home: { city: string; state: string; zip: string }): string {
  return `${home.city}, ${home.state} ${home.zip}`
}

/** `7421 Quillfeather Way, Citrus Heights, CA 95610` */
export function formatAddress(home: {
  address_line: string
  unit?: string | null
  city: string
  state: string
  zip: string
}): string {
  return `${formatStreet(home)}, ${formatCityLine(home)}`
}

/** A `YYYY-MM-DD` calendar date stays that date everywhere; a timestamp is shown in Pacific time. */
function toDate(value: string): { date: Date; timeZone: string } {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? { date: new Date(`${value}T00:00:00Z`), timeZone: 'UTC' }
    : { date: new Date(value), timeZone: TIME_ZONE }
}

/** `Dec 17, 2026` */
export function formatDate(value: string): string {
  const { date, timeZone } = toDate(value)
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

/** `December 2026` */
export function formatMonthYear(value: string): string {
  const { date, timeZone } = toDate(value)
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', year: 'numeric' }).format(date)
}

/** Today's date in Pacific time as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now)
}

/** `1 listing`, `3 listings` */
export function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}
