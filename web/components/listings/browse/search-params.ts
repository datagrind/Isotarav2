// Reads /search query parameters. Pure: never throws, ignores anything unknown or malformed.
import { LIMITS, PRICE_CENTS_MAX } from '@/lib/listings/config'
import { slugify } from '@/lib/listings/slug'
import type { ListingKind, Market, SearchFilters } from '@/lib/listings/types'

export type RawParams = Record<string, string | string[] | undefined>

export type ParsedSearch = {
  /** The kind the form shows and the query uses: `rent` unless `sale` was asked for. */
  kind: ListingKind
  /** Only when the URL named a kind; a canonical landing page needs one. */
  explicitKind: ListingKind | undefined
  city: string
  zipParam: string
  /** Whole dollars. */
  min: number | undefined
  max: number | undefined
  /** `0`–`4`; 4 means "4 or more". */
  beds: number | undefined
  baths: number | undefined
  q: string
  page: number
}

function first(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value : ''
}

function dollars(text: string): number | undefined {
  const cleaned = text.replace(/[$,\s]/g, '')
  if (!/^[0-9]{1,12}$/.test(cleaned)) return undefined
  const value = Number(cleaned)
  return value * 100 <= PRICE_CENTS_MAX ? value : undefined
}

export function parseSearch(raw: RawParams): ParsedSearch {
  const kindText = first(raw.kind)
  const explicitKind = kindText === 'rent' || kindText === 'sale' ? kindText : undefined
  const bedsText = first(raw.beds)
  const bathsText = first(raw.baths)
  const pageText = first(raw.page)
  const zip = first(raw.zip).trim()
  return {
    kind: explicitKind ?? 'rent',
    explicitKind,
    city: first(raw.city).trim().slice(0, 60),
    zipParam: /^[0-9]{5}$/.test(zip) ? zip : '',
    min: dollars(first(raw.min)),
    max: dollars(first(raw.max)),
    beds: /^[0-4]$/.test(bedsText) ? Number(bedsText) : undefined,
    baths: ['1', '1.5', '2', '3'].includes(bathsText) ? Number(bathsText) : undefined,
    q: first(raw.q).replace(/\s+/g, ' ').trim().slice(0, LIMITS.searchText),
    page: /^[1-9][0-9]{0,5}$/.test(pageText) ? Number(pageText) : 1,
  }
}

/** The active market a piece of text names: a ZIP, a city name or slug, optionally with the state. */
export function resolveMarket(text: string, markets: Market[]): Market | null {
  const value = text.trim()
  if (!value) return null
  if (/^[0-9]{5}$/.test(value)) return markets.find((market) => market.zip === value) ?? null
  const slug = slugify(value)
  if (!slug) return null
  return (
    markets.find((market) => {
      const city = market.city_slug
      const state = market.state.toLowerCase()
      return slug === city || slug === `${city}-${state}`
    }) ?? null
  )
}

export type SearchPlan = {
  filters: SearchFilters
  /** The market the city text named, if any. */
  market: Market | null
  /** True when the city text named something that is not a live market. */
  unknownCity: boolean
  /** The address text still to match (empty when `q` turned out to be a city). */
  address: string
}

/** Turns the parsed parameters into query filters. A city typed into the address box still counts as a city. */
export function planSearch(parsed: ParsedSearch, markets: Market[]): SearchPlan {
  let market = resolveMarket(parsed.city || parsed.zipParam, markets)
  let address = parsed.q
  // The home page has one box, "City, ZIP or address", and sends it as `q`.
  if (!market && !parsed.city && !parsed.zipParam && address) {
    const named = resolveMarket(address, markets)
    if (named) {
      market = named
      address = ''
    }
  }
  const zipTyped = /^[0-9]{5}$/.test(parsed.city || parsed.zipParam)
  const unknownCity = !market && Boolean(parsed.city || parsed.zipParam)

  const filters: SearchFilters = { kind: parsed.kind }
  if (market) {
    filters.state = market.state
    filters.citySlug = market.city_slug
    if (zipTyped) filters.zip = market.zip
  }
  if (parsed.min !== undefined) filters.minPriceCents = parsed.min * 100
  if (parsed.max !== undefined) filters.maxPriceCents = parsed.max * 100
  if (parsed.beds !== undefined) {
    if (parsed.beds === 4) filters.minBeds = 4
    else filters.beds = parsed.beds
  }
  if (parsed.baths !== undefined) filters.minBaths = parsed.baths
  if (address) filters.q = address
  return { filters, market, unknownCity, address }
}
