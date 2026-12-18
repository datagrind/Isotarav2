// Planning a search: the real reader and database bound to the decisions of search-plan-core.ts.
// Server only.
import { getCityInfo, lookupZip, searchAddresses, suggestAddresses } from '@/lib/listings/addresses'
import { getActiveMarkets } from '@/lib/listings/queries'
import { createAnonClient } from '@/lib/supabase/anon'
import type { Property } from '@/lib/listings/types'
import { findHomes } from './data'
import type { ParsedSearch } from './search-params'
import { planSearchWith, resolvePlaceWith, type CityRow, type PlanDeps, type SearchPlace, type SearchPlan } from './search-plan-core'

export type { AddressResult, SearchPlace, SearchPlan } from './search-plan-core'

const SAFE_PART = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

async function cityRows(citySlug: string): Promise<CityRow[]> {
  const { data, error } = await createAnonClient()
    .from('public_cities')
    .select('state, city_slug, city, listing_count')
    .eq('city_slug', citySlug)
  if (error) throw new Error(`public_cities: ${error.message}`)
  return (data ?? []) as CityRow[]
}

async function homesAt(keys: { state: string; citySlug: string; key: string }[]): Promise<Property[]> {
  const groups = keys
    .filter((entry) => /^[A-Z]{2}$/.test(entry.state) && SAFE_PART.test(entry.citySlug) && SAFE_PART.test(entry.key))
    .map((entry) => `and(state.eq.${entry.state},city_slug.eq.${entry.citySlug},address_key.eq.${entry.key})`)
  if (groups.length === 0) return []
  const { data, error } = await createAnonClient().from('properties').select('*').or(groups.join(',')).limit(groups.length * 4)
  if (error) throw new Error(`homesAt: ${error.message}`)
  return (data ?? []) as Property[]
}

const real: PlanDeps = {
  lookupZip,
  getCityInfo,
  searchAddresses,
  suggestAddresses,
  cityRows,
  activeMarkets: () => getActiveMarkets(),
  findHomes: (text, scope, limit) => findHomes(text, scope, limit),
  homesAt,
}

/** The place a piece of text names (a ZIP, `City, ST` or a city name), or null. */
export function resolvePlace(text: string): Promise<SearchPlace | null> {
  return resolvePlaceWith(real, text)
}

export function planSearch(parsed: ParsedSearch): Promise<SearchPlan> {
  return planSearchWith(real, parsed)
}
