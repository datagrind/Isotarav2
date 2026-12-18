// Provider for `tract_stats`: figures for the Census tract a home is in, from the American Community
// Survey 5-year estimates, read from the per-county files that scripts/addresses/enrich-acs.ts builds.
import type { FactValue, Property } from '../types.ts'
import type { FactProvider } from './provider.ts'
import { currentPointer, readJson } from './bucket.ts'

export const ACS_FIELDS = [
  'pop',
  'median_age',
  'median_household_income',
  'median_gross_rent',
  'median_home_value',
  'owner_occupied',
  'renter_occupied',
  'median_year_built',
] as const

export type AcsField = (typeof ACS_FIELDS)[number]
export type AcsRecord = Record<AcsField, number | null>

const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const dollars = (n: number) => `$${int.format(n)}`

/** A tract code as the Census writes it: '008140' -> '81.40', '001200' -> '12', '980000' -> '9800'. */
export function tractName(code: string): string {
  const whole = String(Number(code.slice(0, 4)))
  const decimals = code.slice(4, 6)
  return decimals === '00' ? whole : `${whole}.${decimals}`
}

export function formatIncome(n: number): string {
  if (n === 250001) return '$250,000 or more'
  if (n === 2499) return 'Less than $2,500'
  return dollars(n)
}

export function formatRent(n: number): string {
  if (n === 3501) return '$3,500 or more'
  if (n === 99) return 'Less than $100'
  return dollars(n)
}

export function formatHomeValue(n: number): string {
  if (n === 2000001) return '$2,000,000 or more'
  if (n === 9999) return 'Less than $10,000'
  return dollars(n)
}

export function formatYearBuilt(n: number): string {
  if (n === 1938) return '1939 or earlier'
  if (n === 2021) return '2020 or later'
  return String(n)
}

/** Whole percentages of owner + renter occupied homes; null when either is missing or the sum is 0. */
export function occupancyPercents(owner: number | null, renter: number | null): { owned: string; rented: string } | null {
  if (owner === null || renter === null || owner + renter <= 0) return null
  const total = owner + renter
  return { owned: `${Math.round((owner / total) * 100)}%`, rented: `${Math.round((renter / total) * 100)}%` }
}

export function buildTractValue(record: AcsRecord, tract: string, period: string, builtAt: string): FactValue | null {
  const items: { label: string; value: string }[] = []
  const add = (label: string, value: string | null) => {
    if (value !== null) items.push({ label, value })
  }
  const pick = (field: AcsField, format: (n: number) => string) => {
    const value = record[field]
    return value === null ? null : format(value)
  }
  add('Population', pick('pop', (n) => int.format(n)))
  add('Median age', pick('median_age', (n) => String(n)))
  add('Median household income', pick('median_household_income', formatIncome))
  add('Median gross rent', pick('median_gross_rent', formatRent))
  add('Median home value', pick('median_home_value', formatHomeValue))
  const shares = occupancyPercents(record.owner_occupied, record.renter_occupied)
  add('Homes owned by their occupants', shares ? shares.owned : null)
  add('Homes rented', shares ? shares.rented : null)
  add('Median year built', pick('median_year_built', formatYearBuilt))
  if (items.length === 0) return null
  return {
    text: `Estimates for Census tract ${tractName(tract)}.`,
    items,
    detail: 'Survey estimates for the whole tract, not for this home.',
    source: `U.S. Census Bureau, American Community Survey 5-year estimates, ${period.replace('-', '–')}`,
    asOf: builtAt.slice(0, 10),
  }
}

type CountyFile = { built_at: string; fields: string[]; period: string; tracts: Record<string, (number | null)[]> }

export async function loadTractStats(property: Property): Promise<FactValue | null> {
  try {
    const geoid = property.tract_geoid
    if (typeof geoid !== 'string' || !/^\d{11}$/.test(geoid)) return null
    const county = geoid.slice(0, 5)
    const tract = geoid.slice(5)
    const state = property.state
    if (typeof state !== 'string' || !/^[A-Za-z]{2}$/.test(state)) return null
    const current = await currentPointer()
    const year = current?.acs
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) return null
    const file = (await readJson(`acs/v=${year}/state=${state.toUpperCase()}/county=${county}.json`)) as CountyFile | null
    const row = file?.tracts?.[tract]
    if (!file || !Array.isArray(row) || !Array.isArray(file.fields)) return null
    const record = {} as AcsRecord
    for (const field of ACS_FIELDS) {
      const at = file.fields.indexOf(field)
      const value = at === -1 ? null : row[at]
      record[field] = typeof value === 'number' && Number.isFinite(value) ? value : null
    }
    return buildTractValue(record, tract, String(file.period), String(file.built_at))
  } catch {
    return null
  }
}

export const acsProvider: FactProvider = {
  key: 'tract_stats',
  label: 'Neighborhood statistics',
  status: 'available',
  summary: 'Population, income, rent and home values for the Census tract, from the American Community Survey.',
  load: loadTractStats,
}
