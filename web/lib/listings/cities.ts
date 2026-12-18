// Cities: the places that have a page at /{state}/{city}. A city exists when it has a home row
// (the view `listings.public_cities`) or when the address files have it (`getCityInfo`).
// No Next.js imports: Node (tests, scripts) loads this file directly.

import { getCityInfo } from './addresses/index.ts'
import { indexSample } from './config.ts'
import { getActiveMarkets, getPublicCity, listPublicCities } from './queries.ts'
import type { Market, PublicCity } from './types.ts'

export type City = {
  /** Two-letter code, upper case: 'CA'. */
  state: string
  /** Display name. */
  city: string
  city_slug: string
  /** Homes with a row, any source. */
  homeCount: number
  /** `indexable_count`, plus `sample_indexable_count` when sample homes are indexed. */
  indexableCount: number
  /** Public listings. */
  listingCount: number
  /** Addresses in the address files; null when the files do not have the city. */
  addressCount: number | null
  lastmod: string | null
}

type CityInfo = { name: string; addresses: number }

const STATE_CODE = /^[A-Za-z]{2}$/
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** The sample rule: sample homes count toward indexing only when `includeSample` is on. */
export function indexableCountOf(row: PublicCity, includeSample: boolean): number {
  return row.indexable_count + (includeSample ? row.sample_indexable_count : 0)
}

/** One city from a `public_cities` row and the address files' view of the same city (either may be missing). */
export function mergeCity(
  state: string,
  citySlug: string,
  row: PublicCity | null,
  info: CityInfo | null,
  includeSample: boolean,
): City | null {
  if (!row && !info) return null
  return {
    state: state.toUpperCase(),
    city: info?.name || row?.city || citySlug,
    city_slug: citySlug,
    homeCount: row?.home_count ?? 0,
    indexableCount: row ? indexableCountOf(row, includeSample) : 0,
    listingCount: row?.listing_count ?? 0,
    addressCount: info ? info.addresses : null,
    lastmod: row?.lastmod ?? null,
  }
}

function fromRow(row: PublicCity, includeSample: boolean): City {
  return mergeCity(row.state, row.city_slug, row, null, includeSample) as City
}

function byName(a: City, b: City): number {
  return (
    a.city.localeCompare(b.city, 'en') || a.state.localeCompare(b.state) || a.city_slug.localeCompare(b.city_slug)
  )
}

/**
 * The cities to offer on the home page, the footer and the post page: cities with listings, most
 * listings first and then by name, cut to `limit`; then the active markets that are not already
 * in that list (one per city), by name.
 */
export function selectBrowseCities(
  rows: PublicCity[],
  markets: Pick<Market, 'state' | 'city' | 'city_slug'>[],
  limit: number,
  includeSample: boolean,
): City[] {
  const cut = Math.max(0, Math.floor(limit))
  const byKey = new Map(rows.map((row) => [`${row.state}/${row.city_slug}`, row]))
  const withListings = rows
    .filter((row) => row.listing_count > 0)
    .map((row) => fromRow(row, includeSample))
    .sort((a, b) => b.listingCount - a.listingCount || byName(a, b))
    .slice(0, cut)
  const seen = new Set(withListings.map((city) => `${city.state}/${city.city_slug}`))
  const extra: City[] = []
  for (const market of markets) {
    const state = market.state.toUpperCase()
    const key = `${state}/${market.city_slug}`
    if (seen.has(key)) continue
    seen.add(key)
    const row = byKey.get(key)
    extra.push(
      row
        ? { ...fromRow(row, includeSample), city: market.city }
        : { state, city: market.city, city_slug: market.city_slug, homeCount: 0, indexableCount: 0, listingCount: 0, addressCount: null, lastmod: null },
    )
  }
  return [...withListings, ...extra.sort(byName)]
}

/**
 * The city at `/{state}/{city}`: the home rows and the address files, read in parallel. Null when
 * neither has it, or when the arguments are not a state code and a slug. An unreachable address
 * store counts as "the files do not have the city", so a city with homes still renders.
 */
export async function getCity(state: string, citySlug: string): Promise<City | null> {
  if (!STATE_CODE.test(state) || !SLUG.test(citySlug)) return null
  const [row, info] = await Promise.all([
    getPublicCity(state, citySlug),
    getCityInfo(state, citySlug).catch(() => null),
  ])
  return mergeCity(state, citySlug, row, info, indexSample())
}

/** Every city that has a home row. `addressCount` is null (the files are not read). */
export async function listCitiesWithHomes(): Promise<City[]> {
  const includeSample = indexSample()
  return (await listPublicCities()).map((row) => fromRow(row, includeSample))
}

/** The cities to offer on the home page, the footer and the post page. */
export async function browseCities(limit = 24): Promise<City[]> {
  const [rows, markets] = await Promise.all([listPublicCities(), getActiveMarkets()])
  return selectBrowseCities(rows, markets, limit, indexSample())
}
