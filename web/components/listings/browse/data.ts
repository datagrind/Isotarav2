// Reads shared by the browse pages and the sitemaps. Server only. Every read goes through
// lib/listings/queries.ts (anonymous client, row-level security applies).
import { cache } from 'react'
import { countCombos, combosForKind, comboKey } from '@/lib/listings/landing'
import { getActiveMarkets, listingFacets, searchPropertiesByAddress } from '@/lib/listings/queries'
import type { LandingCombo, ListingKind, Market, Property } from '@/lib/listings/types'
import { cityPath } from '@/lib/listings/urls'
import { createAnonClient } from '@/lib/supabase/anon'
import { isSupabaseConfigured } from '@/lib/supabase/env'

/** The result of a read, or `fallback` when the database cannot be reached (build without a database). */
export async function settle<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  if (!isSupabaseConfigured()) return fallback
  try {
    return await read()
  } catch {
    return fallback
  }
}

/** One market per city: a city with several ZIPs is listed once. */
export const activeCities = cache(async (): Promise<Market[]> => {
  const seen = new Map<string, Market>()
  for (const market of await getActiveMarkets()) {
    const key = cityPath(market)
    if (!seen.has(key)) seen.set(key, market)
  }
  return [...seen.values()].sort((a, b) => a.city.localeCompare(b.city))
})

/** Listings per landing page for all 72 pages of a city, from one query. */
export const cityCounts = cache(async (state: string, citySlug: string): Promise<Map<string, number>> => {
  return countCombos(await listingFacets({ state, citySlug }))
})

export type CountedCombo = { combo: LandingCombo; count: number }

/** The pages of one kind that have at least one listing, in ladder order. */
export function combosWithListings(kind: ListingKind, counts: Map<string, number>): CountedCombo[] {
  return combosForKind(kind)
    .map((combo) => ({ combo, count: counts.get(comboKey(combo)) ?? 0 }))
    .filter((item) => item.count > 0)
}

/**
 * Homes whose address contains the text. `searchPropertiesByAddress` matches the start of the
 * address, so "7716 Emberg" finds a home but "Emberglass" does not; a street name alone is how an
 * owner is likely to search, so the rest of the list is topped up with a contains match.
 */
export async function findHomes(
  text: string,
  scope: { state?: string; citySlug?: string },
  limit = 10,
): Promise<Property[]> {
  const prefix = await searchPropertiesByAddress(text, { ...scope, limit })
  if (prefix.length >= limit) return prefix
  const needle = text
    .replace(/[,()*"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .replace(/[\\%_]/g, (char) => `\\${char}`)
  if (!needle) return prefix
  let query = createAnonClient().from('properties').select('*').ilike('address_line', `%${needle}%`)
  if (scope.state) query = query.eq('state', scope.state.toUpperCase())
  if (scope.citySlug) query = query.eq('city_slug', scope.citySlug)
  const { data, error } = await query.order('address_slug', { ascending: true }).limit(limit)
  if (error) throw new Error(`findHomes: ${error.message}`)
  const seen = new Set(prefix.map((home) => home.id))
  const extra = ((data ?? []) as Property[]).filter((home) => !seen.has(home.id))
  return [...prefix, ...extra].slice(0, limit)
}

/** Every active market (one per ZIP), read once per request. */
export const allMarkets = cache(async (): Promise<Market[]> => getActiveMarkets())
