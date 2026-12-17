// Long-tail landing pages: city × kind × bedrooms × price band (36 per kind, 72 per city).
// Pure functions; no framework imports.

import { BED_BUCKETS, PRICE_BANDS } from './config.ts'
import { formatMoney, plural } from './format.ts'
import type { LandingCombo, ListingKind, SearchFilters } from './types.ts'
import { bandSlug, bedBucket } from './urls.ts'

type Facet = { kind: ListingKind; beds: number | null; price_cents: number }
type MarketName = { city: string; state: string }

const KINDS: readonly ListingKind[] = ['rent', 'sale']

/** All 36 pages of one kind: any beds first, then each bucket; within each, any price first, then each band. */
export function combosForKind(kind: ListingKind): LandingCombo[] {
  const out: LandingCombo[] = []
  for (const beds of [null, ...BED_BUCKETS]) {
    for (const maxPrice of [null, ...PRICE_BANDS[kind]]) out.push({ kind, beds, maxPrice })
  }
  return out
}

/** All 72 pages, rentals first. */
export function allLandingCombos(): LandingCombo[] {
  return KINDS.flatMap((kind) => combosForKind(kind))
}

function parseBand(kind: ListingKind, segment: string): number | null {
  return PRICE_BANDS[kind].find((band) => bandSlug(band) === segment) ?? null
}

/**
 * The page for the optional `[[...filters]]` segments after `rentals` / `homes-for-sale`.
 * Accepts `[]`, `[beds]`, `[band]` and `[beds, band]`; everything else is null (404).
 */
export function parseLandingSegments(kind: ListingKind, segments: string[] | undefined): LandingCombo | null {
  const parts = segments ?? []
  if (parts.length === 0) return { kind, beds: null, maxPrice: null }
  if (parts.length > 2) return null
  if (parts.length === 1) {
    const beds = bedBucket(parts[0])
    if (beds) return { kind, beds, maxPrice: null }
    const maxPrice = parseBand(kind, parts[0])
    return maxPrice === null ? null : { kind, beds: null, maxPrice }
  }
  const beds = bedBucket(parts[0])
  const maxPrice = parseBand(kind, parts[1])
  return beds && maxPrice !== null ? { kind, beds, maxPrice } : null
}

/** `rent|2-bedroom|2000`, `sale|any|any` */
export function comboKey(combo: LandingCombo): string {
  return `${combo.kind}|${combo.beds?.slug ?? 'any'}|${combo.maxPrice ?? 'any'}`
}

/** Search filters that select exactly the listings of a landing page. */
export function comboFilters(combo: LandingCombo, city: { state: string; city_slug: string }): SearchFilters {
  const filters: SearchFilters = { kind: combo.kind, state: city.state.toUpperCase(), citySlug: city.city_slug }
  if (combo.beds) {
    if (combo.beds.orMore) filters.minBeds = combo.beds.beds
    else filters.beds = combo.beds.beds
  }
  if (combo.maxPrice !== null) filters.maxPriceCents = combo.maxPrice * 100
  return filters
}

/** Whether a listing belongs on a landing page. Unknown bedrooms match only "any bedrooms". */
export function matchesCombo(facet: Facet, combo: LandingCombo): boolean {
  if (facet.kind !== combo.kind) return false
  if (combo.beds) {
    if (facet.beds === null) return false
    if (combo.beds.orMore ? facet.beds < combo.beds.beds : facet.beds !== combo.beds.beds) return false
  }
  if (combo.maxPrice !== null && facet.price_cents > combo.maxPrice * 100) return false
  return true
}

/** Listings per page key, for all 72 combos (zero included). */
export function countCombos(facets: Facet[]): Map<string, number> {
  const counts = new Map<string, number>()
  const combos = allLandingCombos()
  for (const combo of combos) counts.set(comboKey(combo), 0)
  for (const facet of facets) {
    for (const combo of combos) {
      if (matchesCombo(facet, combo)) counts.set(comboKey(combo), (counts.get(comboKey(combo)) ?? 0) + 1)
    }
  }
  return counts
}

function noun(kind: ListingKind): string {
  return kind === 'rent' ? 'rentals' : 'homes for sale'
}

function subject(combo: LandingCombo): string {
  const base = noun(combo.kind)
  if (combo.beds) return `${combo.beds.label} ${base}`
  return base.charAt(0).toUpperCase() + base.slice(1)
}

function priceSuffix(combo: LandingCombo): string {
  return combo.maxPrice === null ? '' : ` under ${formatMoney(combo.maxPrice * 100)}`
}

/** The H1: `2 bedroom rentals in Citrus Heights, CA under $2,000`. */
export function landingHeading(combo: LandingCombo, market: MarketName): string {
  return `${subject(combo)} in ${market.city}, ${market.state}${priceSuffix(combo)}`
}

/** The `<title>` text, without the site name. */
export function landingTitle(combo: LandingCombo, market: MarketName): string {
  return landingHeading(combo, market)
}

/** One honest sentence for the meta description. Never states a number it was not given. */
export function landingDescription(combo: LandingCombo, market: MarketName, count: number): string {
  const heading = landingHeading(combo, market)
  const lower = heading.charAt(0).toLowerCase() + heading.slice(1)
  if (count <= 0) {
    return `No ${lower} are listed right now. Browse nearby pages, or list your home free.`
  }
  const lead = count === 1 ? 'Browse the 1 listing' : `Browse all ${plural(count, 'listing')}`
  return `${lead} matching ${lower}. Every home has its own public page.`
}

function sameCombo(a: LandingCombo, b: LandingCombo): boolean {
  return comboKey(a) === comboKey(b)
}

/** Nearest broader pages, most specific first: drop the price band, drop the beds, the kind root. */
export function broaderCombos(combo: LandingCombo): LandingCombo[] {
  const candidates: LandingCombo[] = [
    { kind: combo.kind, beds: combo.beds, maxPrice: null },
    { kind: combo.kind, beds: null, maxPrice: combo.maxPrice },
    { kind: combo.kind, beds: null, maxPrice: null },
  ]
  const out: LandingCombo[] = []
  for (const candidate of candidates) {
    if (sameCombo(candidate, combo) || out.some((seen) => sameCombo(seen, candidate))) continue
    out.push(candidate)
  }
  return out
}

/** Sibling pages: same kind and beds with the other bands; same kind and price with the other bed buckets. */
export function relatedCombos(combo: LandingCombo): LandingCombo[] {
  const out: LandingCombo[] = []
  for (const maxPrice of PRICE_BANDS[combo.kind]) {
    if (maxPrice !== combo.maxPrice) out.push({ kind: combo.kind, beds: combo.beds, maxPrice })
  }
  for (const beds of BED_BUCKETS) {
    if (beds.slug !== combo.beds?.slug) out.push({ kind: combo.kind, beds, maxPrice: combo.maxPrice })
  }
  return out
}

/** The landing page a `/search` query is exactly equal to, or null. Used to canonicalise search URLs. */
export function comboForSearch(params: {
  kind?: ListingKind
  beds?: number
  minBeds?: number
  min?: number
  max?: number
  baths?: number
  q?: string
}): LandingCombo | null {
  const kind = params.kind
  if (!kind) return null
  if (params.min !== undefined || params.baths !== undefined) return null
  if (params.q !== undefined && params.q.trim() !== '') return null
  if (params.beds !== undefined && params.minBeds !== undefined) return null

  let beds = null
  if (params.beds !== undefined) {
    beds = BED_BUCKETS.find((bucket) => !bucket.orMore && bucket.beds === params.beds) ?? null
    if (!beds) return null
  } else if (params.minBeds !== undefined) {
    beds = BED_BUCKETS.find((bucket) => bucket.orMore && bucket.beds === params.minBeds) ?? null
    if (!beds) return null
  }

  let maxPrice: number | null = null
  if (params.max !== undefined) {
    maxPrice = PRICE_BANDS[kind].find((band) => band === params.max) ?? null
    if (maxPrice === null) return null
  }
  return { kind, beds, maxPrice }
}
