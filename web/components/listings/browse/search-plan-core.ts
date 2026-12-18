// What /search does with its parameters: which place the text names, which addresses from the
// address files and which homes with a row match. All decisions live here, with the reader and the
// database passed in, so the unit tests can run them with fakes. `search-plan.ts` binds the real
// ones. No Next.js import: Node loads this file directly, so imports are relative with `.ts`.
import { AddressStoreError, type AddressHit } from '../../../lib/listings/addresses/index.ts'
import { addressKey } from '../../../lib/listings/addresses/key.ts'
import { STATE_CODES, parseSearch, type SearchText } from '../../../lib/listings/addresses/text.ts'
import { slugify } from '../../../lib/listings/slug.ts'
import type { Market, Property, SearchFilters } from '../../../lib/listings/types.ts'
import { propertyPath } from '../../../lib/listings/urls.ts'
import type { ParsedSearch } from './search-params.ts'

export type SearchPlace = { state: string; city?: string; citySlug?: string; zip?: string }
/** An address from the files that has no row in the database. */
export type AddressResult = { line: string; cityLine: string; path: string }
export type SearchPlan = {
  filters: SearchFilters
  place: SearchPlace | null
  /** The city or ZIP text named something we could not place. */
  unknownPlace: boolean
  /** The street text still to match ('' when there is none). */
  address: string
  /** The street part of `address`, without the place; equals `address` unless the text held a whole address. */
  street: string
  /** Homes with a row that match the address. */
  homes: Property[]
  /** Addresses from the files that match and have no row. */
  addresses: AddressResult[]
  addressNote: 'none' | 'need-number' | 'need-place' | 'unavailable'
}

/** A row of the view `listings.public_cities`, as far as the plan reads it. */
export type CityRow = { state: string; city_slug: string; city: string; listing_count: number }

export type PlanDeps = {
  lookupZip(zip: string): Promise<{ state: string; cities: { slug: string; name: string }[] } | null>
  getCityInfo(state: string, citySlug: string): Promise<{ name: string } | null>
  searchAddresses(
    q: string,
    limit: number,
  ): Promise<{ place: { state: string; citySlug?: string; zip?: string } | null; hits: AddressHit[] }>
  suggestAddresses(place: { zip: string } | { state: string; citySlug: string }, text: string, limit: number): Promise<AddressHit[]>
  /** Every `public_cities` row with this city slug (any state). */
  cityRows(citySlug: string): Promise<CityRow[]>
  activeMarkets(): Promise<Market[]>
  findHomes(text: string, scope: { state?: string; citySlug?: string }, limit: number): Promise<Property[]>
  /** The rows whose (state, city_slug, address_key) equals one of the given keys, in one query. */
  homesAt(keys: { state: string; citySlug: string; key: string }[]): Promise<Property[]>
}

const ZIP = /^[0-9]{5}$/
const HOME_LIMIT = 10
const ADDRESS_LIMIT = 10
/** A ZIP place searches the whole state for typed text, then keeps the ZIP's homes: look at more rows first. */
const ZIP_SCAN_LIMIT = 50
/** A ZIP can span several cities: look for the typed key in at most this many of them. */
const ZIP_CITY_LIMIT = 12

function stateOf(word: string): string | null {
  const code = word.toUpperCase()
  return /^[A-Za-z]{2}$/.test(word) && STATE_CODES.has(code) ? code : null
}

/** Reads the database side of a lookup; a failed read counts as "not found" so a place can still come from the files. */
async function settled<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read()
  } catch {
    return fallback
  }
}

/** The place a piece of text names: a ZIP, `City, ST`, or a city name. null when it names none. */
export async function resolvePlaceWith(deps: PlanDeps, text: string): Promise<SearchPlace | null> {
  const value = text.replace(/\s+/g, ' ').trim()
  if (!value) return null

  if (ZIP.test(value)) {
    let info: Awaited<ReturnType<PlanDeps['lookupZip']>> = null
    try {
      info = await deps.lookupZip(value)
    } catch (error) {
      if (!(error instanceof AddressStoreError)) throw error
    }
    const city = info?.cities[0]
    if (info && city) return { state: info.state, zip: value, citySlug: city.slug, city: city.name }
    if (info) return { state: info.state, zip: value }
    // The reader does not know the ZIP (or is off): a market of the database may.
    const market = (await settled(() => deps.activeMarkets(), [])).find((row) => row.zip === value)
    return market ? { state: market.state, zip: value, citySlug: market.city_slug, city: market.city } : null
  }

  // "San Diego, CA" or "san diego ca": the last word is a state.
  const words = value.replace(/,/g, ' ').split(' ').filter(Boolean)
  const state = words.length >= 2 ? stateOf(words[words.length - 1]) : null
  if (state) {
    const slug = slugify(words.slice(0, -1).join(' '))
    if (slug) {
      let name: string | null = null
      try {
        name = (await deps.getCityInfo(state, slug))?.name ?? null
      } catch (error) {
        if (!(error instanceof AddressStoreError)) throw error
      }
      if (name === null) {
        const row = (await settled(() => deps.cityRows(slug), [])).find((candidate) => candidate.state === state && candidate.city_slug === slug)
        if (row) name = row.city
      }
      if (name === null) {
        const market = (await settled(() => deps.activeMarkets(), [])).find((candidate) => candidate.state === state && candidate.city_slug === slug)
        if (market) name = market.city
      }
      if (name !== null) return { state, city: name, citySlug: slug }
    }
  }

  // No state, or nothing found for the text read as "city, state": the whole text is a city name.
  const slug = slugify(value)
  if (!slug) return null
  const rows = (await settled(() => deps.cityRows(slug), [])).filter((row) => row.city_slug === slug)
  rows.sort((a, b) => b.listing_count - a.listing_count || (a.state < b.state ? -1 : a.state > b.state ? 1 : 0))
  if (rows[0]) return { state: rows[0].state, city: rows[0].city, citySlug: slug }
  const markets = (await settled(() => deps.activeMarkets(), []))
    .filter((market) => market.city_slug === slug)
    .sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : 0))
  return markets[0] ? { state: markets[0].state, city: markets[0].city, citySlug: slug } : null
}

function buildFilters(parsed: ParsedSearch, place: SearchPlace | null, text: string): SearchFilters {
  const filters: SearchFilters = { kind: parsed.kind }
  if (place) {
    filters.state = place.state
    if (place.zip) filters.zip = place.zip
    else if (place.citySlug) filters.citySlug = place.citySlug
  }
  if (parsed.min !== undefined) filters.minPriceCents = parsed.min * 100
  if (parsed.max !== undefined) filters.maxPriceCents = parsed.max * 100
  if (parsed.beds !== undefined) {
    if (parsed.beds === 4) filters.minBeds = 4
    else filters.beds = parsed.beds
  }
  if (parsed.baths !== undefined) filters.minBaths = parsed.baths
  if (text) filters.q = text
  return filters
}

function cityLineOf(hit: AddressHit): string {
  return `${hit.city}, ${hit.state}${hit.zip ? ` ${hit.zip}` : ''}`
}

/** The place of a whole-address search, with the city's name filled in. */
async function namedPlace(
  deps: PlanDeps,
  found: { state: string; citySlug?: string; zip?: string },
  hits: AddressHit[],
): Promise<SearchPlace> {
  const place: SearchPlace = { state: found.state }
  if (found.citySlug) place.citySlug = found.citySlug
  if (found.zip) place.zip = found.zip
  let city: string | undefined = hits[0]?.city
  if (!city && found.zip) {
    const info = await settled(() => deps.lookupZip(found.zip as string), null)
    city = info?.cities.find((entry) => entry.slug === found.citySlug)?.name ?? info?.cities[0]?.name
    if (!found.citySlug && info?.cities[0]) place.citySlug = info.cities[0].slug
  }
  if (!city && found.citySlug) city = (await settled(() => deps.getCityInfo(found.state, found.citySlug as string), null))?.name
  if (city) place.city = city
  return place
}

/** The street part of a parsed whole address, given the city slugs the place can mean. */
function streetOf(text: SearchText, citySlugs: string[]): string {
  if (text.commaCity !== null) return text.street
  return text.runs.find((run) => citySlugs.includes(run.slug))?.street ?? text.street
}

/**
 * The place of a whole address that the address files do not know (a state without files, a store
 * that is off): from its ZIP, else from the city it names after a comma, else from the words before
 * the state. null when none of them is a place we know.
 */
async function placeOfText(deps: PlanDeps, text: SearchText): Promise<{ place: SearchPlace; street: string } | null> {
  if (text.zip) {
    const place = await resolvePlaceWith(deps, text.zip)
    if (place) {
      const info = await settled(() => deps.lookupZip(text.zip as string), null)
      return { place, street: streetOf(text, info?.cities.map((city) => city.slug) ?? []) }
    }
  }
  if (text.state && text.commaCity) {
    const place = await resolvePlaceWith(deps, `${text.commaCity.replaceAll('-', ' ')}, ${text.state}`)
    if (place && place.citySlug === text.commaCity) return { place, street: text.street }
  }
  if (text.state) {
    for (const run of text.runs) {
      const place = await resolvePlaceWith(deps, `${run.slug.replaceAll('-', ' ')}, ${text.state}`)
      if (place && place.citySlug === run.slug) return { place, street: run.street }
    }
  }
  return null
}

/**
 * The rows to look for by the key of what was typed ("6603 kapiolani boulevard" finds the row stored as
 * "6603 Kapiolani Blvd"), in the city of the place, or in each city of its ZIP. Same rule as
 * `findOrCreateHome` uses when someone posts or claims. Empty when the text has no house number, makes
 * no slug, or no city is known.
 */
async function typedKeys(deps: PlanDeps, place: SearchPlace, typed: string): Promise<{ state: string; citySlug: string; key: string }[]> {
  if (!/^[0-9]/.test(typed)) return []
  let key = ''
  try {
    key = addressKey(slugify(typed))
  } catch {
    return []
  }
  if (!key) return []
  if (place.citySlug && !place.zip) return [{ state: place.state, citySlug: place.citySlug, key }]
  if (!place.zip) return []
  let info: Awaited<ReturnType<PlanDeps['lookupZip']>> = null
  try {
    info = await deps.lookupZip(place.zip)
  } catch (error) {
    if (!(error instanceof AddressStoreError)) throw error
  }
  return (info?.cities ?? []).slice(0, ZIP_CITY_LIMIT).map((city) => ({ state: place.state, citySlug: city.slug, key }))
}

export async function planSearchWith(deps: PlanDeps, parsed: ParsedSearch): Promise<SearchPlan> {
  const placeText = parsed.city || parsed.zipParam
  let place = placeText ? await resolvePlaceWith(deps, placeText) : null
  const empty = (unknownPlace: boolean): SearchPlan => ({
    filters: buildFilters(parsed, null, parsed.q),
    place: null,
    unknownPlace,
    address: parsed.q,
    street: parsed.q,
    homes: [],
    addresses: [],
    addressNote: 'none',
  })
  if (placeText && !place) return empty(true)

  let address = parsed.q
  let wholeAddress = false
  let hits: AddressHit[] = []
  let unavailable = false
  let street: string | null = null
  /** The text named a place that we could not resolve. */
  let namedUnknownPlace = false

  // The home page has one box, "City, ZIP or address", and sends it as `q`.
  if (!placeText && address) {
    if (ZIP.test(address)) {
      const named = await resolvePlaceWith(deps, address)
      if (!named) return empty(true)
      place = named
      address = ''
    } else if (!/^[0-9]/.test(address)) {
      const named = await resolvePlaceWith(deps, address)
      if (named) {
        place = named
        address = ''
      }
    } else {
      const text = parseSearch(address)
      let found: Awaited<ReturnType<PlanDeps['searchAddresses']>> | null = null
      try {
        found = await deps.searchAddresses(address, ADDRESS_LIMIT)
      } catch (error) {
        if (!(error instanceof AddressStoreError)) throw error
        unavailable = true
      }
      if (found?.place) {
        wholeAddress = true
        hits = found.hits
        place = await namedPlace(deps, found.place, found.hits)
        street = text ? streetOf(text, found.place.citySlug ? [found.place.citySlug] : []) : address
      } else if (text) {
        // The files do not know the place (a state without address files, a store that is off): the text may still name it.
        const guess = await placeOfText(deps, text)
        if (guess) {
          wholeAddress = true
          place = guess.place
          street = guess.street
          hits = []
        } else {
          namedUnknownPlace = true
        }
      }
    }
  } else if (place && /^[0-9]/.test(address)) {
    const where = place.zip ? { zip: place.zip } : place.citySlug ? { state: place.state, citySlug: place.citySlug } : null
    if (where) {
      try {
        hits = await deps.suggestAddresses(where, address, ADDRESS_LIMIT)
      } catch (error) {
        if (!(error instanceof AddressStoreError)) throw error
        unavailable = true
      }
    }
  }

  // Homes with a row. Text that holds a whole address (and the city) matches no stored address line.
  let textHomes: Property[] = []
  if (wholeAddress && street && place) {
    if (place.zip) {
      textHomes = (await deps.findHomes(street, { state: place.state }, ZIP_SCAN_LIMIT)).filter((home) => home.zip === place?.zip).slice(0, HOME_LIMIT)
    } else if (place.citySlug) {
      textHomes = await deps.findHomes(street, { state: place.state, citySlug: place.citySlug }, HOME_LIMIT)
    }
  } else if (address && !wholeAddress) {
    if (place?.zip) {
      textHomes = (await deps.findHomes(address, { state: place.state }, ZIP_SCAN_LIMIT)).filter((home) => home.zip === place?.zip).slice(0, HOME_LIMIT)
    } else {
      const scope = place ? (place.citySlug ? { state: place.state, citySlug: place.citySlug } : { state: place.state }) : {}
      textHomes = await deps.findHomes(address, scope, HOME_LIMIT)
    }
  }
  // Homes with a row are also found by the key of what was typed, so a spelling that differs from the
  // stored one still finds the home (and a state with no address files has no hits to give the key).
  const wanted = hits.map((hit) => ({ state: hit.state, citySlug: hit.citySlug, key: hit.key }))
  const typed = wholeAddress ? street : address
  if (place && typed) {
    for (const candidate of await typedKeys(deps, place, typed)) {
      if (!wanted.some((item) => item.state === candidate.state && item.citySlug === candidate.citySlug && item.key === candidate.key)) wanted.push(candidate)
    }
  }
  const keyHomes = wanted.length > 0 ? await deps.homesAt(wanted) : []
  const seen = new Set<string>()
  const homes: Property[] = []
  for (const home of [...textHomes, ...keyHomes]) {
    if (seen.has(home.id)) continue
    seen.add(home.id)
    homes.push(home)
  }

  const haveRow = new Set(keyHomes.map((home) => `${home.state}/${home.city_slug}/${home.address_key}`))
  const addresses: AddressResult[] = unavailable
    ? []
    : hits
        .filter((hit) => !haveRow.has(`${hit.state}/${hit.citySlug}/${hit.key}`))
        .map((hit) => ({
          line: hit.addressLine,
          cityLine: cityLineOf(hit),
          path: propertyPath({ state: hit.state, city_slug: hit.citySlug, address_slug: hit.addressSlug }),
        }))

  let addressNote: SearchPlan['addressNote'] = 'none'
  if (unavailable) addressNote = 'unavailable'
  else if (address && !/^[0-9]/.test(address) && homes.length === 0) addressNote = 'need-number'
  else if (address && /^[0-9]/.test(address) && !place && !namedUnknownPlace) addressNote = 'need-place'

  return {
    // A whole address matches no listing text, so the filter carries none; when the reader was down the
    // text stays as it always was (the place came from the text itself, not from a found address).
    filters: buildFilters(parsed, place, wholeAddress && !unavailable ? '' : address),
    place,
    unknownPlace: false,
    address,
    street: street ?? address,
    homes,
    addresses,
    addressNote,
  }
}
