// Turns whatever an adapter yields into a clean `ParcelRecord`, or says why it cannot.
//
// The result is a FRESH object built from an explicit allow-list of ParcelRecord fields, so an
// unexpected key (an owner name, a mailing address, anything) can never pass through. Optional
// facts that are out of range become null; the record is only rejected when its identity is unusable.

import { LIMITS } from '../config.ts'
import type { ParcelRecord, ParcelSale, PropertyType } from '../types.ts'

export type NormaliseResult = { ok: true; value: ParcelRecord } | { ok: false; reason: string }

const PROPERTY_TYPES: readonly PropertyType[] = [
  'single_family',
  'condo',
  'townhouse',
  'multi_family',
  'manufactured',
  'land',
  'other',
]

const INT_MAX = 2_147_483_647

function str(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function strOrNull(value: unknown): string | null {
  return str(value) || null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** numeric(3,1) columns: 0 to 99.9, one decimal. */
function countOrNull(value: unknown): number | null {
  const n = num(value)
  if (n === null || n < 0 || n > 99.9) return null
  return Math.round(n * 10) / 10
}

function positiveIntOrNull(value: unknown): number | null {
  const n = num(value)
  if (n === null) return null
  const whole = Math.round(n)
  return whole > 0 && whole <= INT_MAX ? whole : null
}

function yearOrNull(value: unknown): number | null {
  const n = num(value)
  return n !== null && Number.isInteger(n) && n >= 1700 && n <= 2100 ? n : null
}

function coordinate(value: unknown, limit: number): number | null {
  const n = num(value)
  return n !== null && Math.abs(n) <= limit ? n : null
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  const real = year >= 1000 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return real ? value : null
}

function timestampOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

function sale(value: unknown): ParcelSale | null {
  if (typeof value !== 'object' || value === null) return null
  const input = value as Record<string, unknown>
  const saleDate = isoDate(input.saleDate)
  if (!saleDate) return null
  const price = num(input.priceCents)
  return {
    saleDate,
    priceCents: price !== null && Number.isSafeInteger(price) && price > 0 ? price : null,
    docType: strOrNull(input.docType),
  }
}

export function normaliseParcel(record: unknown, zip: string): NormaliseResult {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return { ok: false, reason: 'record is not an object' }
  }
  const input = record as Record<string, unknown>

  const sourceRef = str(input.sourceRef)
  if (!sourceRef) return { ok: false, reason: 'missing sourceRef' }
  const label = `${sourceRef}: `

  const addressLine = str(input.addressLine)
  if (!addressLine) return { ok: false, reason: `${label}missing address` }
  if (addressLine.length > LIMITS.addressLine) return { ok: false, reason: `${label}address is too long` }
  const city = str(input.city)
  if (!city) return { ok: false, reason: `${label}missing city` }
  const state = str(input.state).toUpperCase()
  if (!/^[A-Z]{2}$/.test(state)) return { ok: false, reason: `${label}missing or invalid state` }
  const recordZip = str(input.zip)
  if (recordZip !== zip) return { ok: false, reason: `${label}ZIP "${recordZip}" is not the requested ZIP ${zip}` }

  const unit = strOrNull(input.unit)
  if (unit && unit.length > LIMITS.unitLabel) return { ok: false, reason: `${label}unit is too long` }

  const propertyType = PROPERTY_TYPES.find((type) => type === input.propertyType) ?? 'other'
  const sales: ParcelSale[] = []
  if (Array.isArray(input.sales)) {
    for (const entry of input.sales) {
      const parsed = sale(entry)
      if (parsed) sales.push(parsed)
    }
  }

  return {
    ok: true,
    value: {
      sourceRef,
      apn: strOrNull(input.apn),
      addressLine,
      unit,
      city,
      state,
      zip: recordZip,
      county: strOrNull(input.county),
      propertyType,
      beds: countOrNull(input.beds),
      baths: countOrNull(input.baths),
      sqft: positiveIntOrNull(input.sqft),
      lotSqft: positiveIntOrNull(input.lotSqft),
      yearBuilt: yearOrNull(input.yearBuilt),
      lat: coordinate(input.lat, 90),
      lng: coordinate(input.lng, 180),
      sourceUpdatedAt: timestampOrNull(input.sourceUpdatedAt),
      sales,
    },
  }
}
