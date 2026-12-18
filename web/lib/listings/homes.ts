// Finding or creating the home at an address. The server is the only writer of homes: it reads the
// address from the address files (or, for an address the files do not have, from the ZIP reference)
// and inserts the row with the service-role client on behalf of the signed-in person, who is named in
// created_by. Everything the function needs is passed in, so it runs under plain Node in tests.
// A home made for a request that then fails is removed again by discardHome (the database function
// listings.discard_home), so a refused post, claim or publish leaves no row behind.
// Nothing here is a server action; the callers (posting, claiming, publishing) are.

import { listingErrorMessage } from './account/listings.ts'
import type { AddressHit } from './addresses/index.ts'
import { addressSlug, slugify } from './slug.ts'
import type { ListingsClient } from '../supabase/service-core.ts'
import type { Market, Property } from './types.ts'

export type HomeInput = {
  /** As typed; already validated (starts with a digit). */
  addressLine: string
  unit: string | null
  /** Five digits. */
  zip: string
  /** Optional hint, two letters, any case. */
  state?: string | null
  /** Optional hint. */
  citySlug?: string | null
}

export type HomeResult =
  | { ok: true; property: Property; created: boolean }
  | { ok: false; field: 'address_line' | 'zip' | null; message: string }

export type ZipInfo = {
  zip: string
  state: string
  /** Null only for the fallback through `markets` (a deployment without an address store). */
  countyFips: string | null
  county: string | null
  cities: { slug: string; name: string }[]
}

export interface HomeDeps {
  /** Service-role client: the only writer of homes. */
  service: ListingsClient
  /** Becomes created_by. */
  userId: string
  addresses: {
    addressStoreConfigured(): boolean
    lookupZip(zip: string): Promise<{
      zip: string
      state: string
      countyFips: string
      county: string
      cities: { slug: string; name: string }[]
    } | null>
    findAddress(state: string, citySlug: string, addressSlug: string): Promise<AddressHit | null>
    addressKey(slug: string): string
  }
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const LOOKUP_FAILED = 'We could not look up that address. Try again in a moment.'

/** The full county name of a Phase 1 market row (`Sacramento` is `Sacramento County`). Empty stays null. */
function fullCountyName(county: string | null): string | null {
  const name = (county ?? '').trim()
  if (!name) return null
  return /(County|Parish|Borough)$/.test(name) ? name : `${name} County`
}

async function marketZipInfo(service: ListingsClient, zip: string): Promise<ZipInfo | null> {
  const { data, error } = await service.from('markets').select('*').eq('zip', zip).limit(1)
  if (error) return null
  const row = ((data ?? [])[0] as Market | undefined) ?? null
  if (!row) return null
  return {
    zip,
    state: row.state,
    countyFips: null,
    county: fullCountyName(row.county),
    cities: [{ slug: row.city_slug, name: row.city }],
  }
}

/** The existing row of the address in the first candidate city that has one, or an error. */
async function selectExisting(
  deps: HomeDeps,
  state: string,
  candidates: string[],
  key: string,
): Promise<{ property: Property | null; error: boolean }> {
  const { data, error } = await deps.service
    .from('properties')
    .select('*')
    .eq('state', state)
    .in('city_slug', candidates)
    .eq('address_key', key)
  if (error) return { property: null, error: true }
  const rows = (data ?? []) as Property[]
  rows.sort((a, b) => candidates.indexOf(a.city_slug) - candidates.indexOf(b.city_slug))
  return { property: rows[0] ?? null, error: false }
}

/**
 * The home at an address, created when it has no row yet. Order: validate, read the ZIP reference,
 * look for a row (any spelling, in the ZIP's cities), look the address up in the address files,
 * insert. The file's spelling of the street wins over what was typed. A concurrent creation of the
 * same address is a unique violation: the row that won is returned.
 */
export async function findOrCreateHome(deps: HomeDeps, input: HomeInput): Promise<HomeResult> {
  const { addresses, service } = deps

  let fullSlug: string
  let baseSlug: string
  try {
    fullSlug = addressSlug(input.addressLine, input.unit)
    baseSlug = slugify(input.addressLine)
  } catch {
    baseSlug = ''
    fullSlug = ''
  }
  if (!baseSlug || !fullSlug) {
    return {
      ok: false,
      field: 'address_line',
      message: 'We could not make a page address from that. Check the street address and unit.',
    }
  }

  const zip = input.zip
  let info: ZipInfo | null
  try {
    info = await addresses.lookupZip(zip)
  } catch {
    return { ok: false, field: null, message: 'We could not check that ZIP code. Try again in a moment.' }
  }
  if (!info && !addresses.addressStoreConfigured()) info = await marketZipInfo(service, zip)
  if (!info || info.cities.length === 0) {
    return { ok: false, field: 'zip', message: `We do not know the ZIP code ${zip}. Check it and try again.` }
  }

  const hint = input.state?.trim().toUpperCase()
  if (hint && hint !== info.state.toUpperCase()) {
    return { ok: false, field: 'zip', message: `ZIP code ${zip} is not in ${hint}. Check the ZIP code.` }
  }
  const state = info.state.toUpperCase()

  const hintSlug = input.citySlug && SLUG.test(input.citySlug) ? input.citySlug : null
  const candidates = [...new Set([...(hintSlug ? [hintSlug] : []), ...info.cities.map((city) => city.slug)])]

  const key = addresses.addressKey(fullSlug)
  const existing = await selectExisting(deps, state, candidates, key)
  if (existing.error) return { ok: false, field: null, message: LOOKUP_FAILED }
  if (existing.property) return { ok: true, property: existing.property, created: false }

  let hit: AddressHit | null = null
  try {
    const hits = await Promise.all(candidates.map((city) => addresses.findAddress(state, city, baseSlug)))
    hit = hits.find((candidate) => candidate !== null) ?? null
  } catch {
    return { ok: false, field: null, message: LOOKUP_FAILED }
  }

  const unit = input.unit ? { unit: input.unit } : {}
  let row: Record<string, unknown>
  if (hit) {
    row = {
      source: 'overture',
      created_by: deps.userId,
      state: hit.state,
      city: hit.city,
      zip: hit.zip || zip,
      address_line: hit.addressLine,
      ...unit,
      county: hit.county,
      county_fips: hit.countyFips,
      tract_geoid: hit.tractGeoid,
      lat: hit.lat,
      lng: hit.lon,
    }
  } else {
    const city = info.cities.find((entry) => entry.slug === hintSlug) ?? info.cities[0]
    row = {
      source: 'user',
      created_by: deps.userId,
      state: info.state,
      city: city.name,
      zip,
      address_line: input.addressLine,
      ...unit,
      county: info.county,
      county_fips: info.countyFips,
    }
  }

  const { data, error } = await service.from('properties').insert(row).select('*').single()
  if (!error && data) return { ok: true, property: data as Property, created: true }

  if (error?.code === '23505') {
    const again = await selectExisting(deps, state, candidates, key)
    if (again.property) return { ok: true, property: again.property, created: false }
  }
  if (error?.code === '23514' && error.message?.includes('new addresses a day')) {
    return { ok: false, field: 'address_line', message: listingErrorMessage(error, 'We could not add that address. Check it and try again.') }
  }
  return { ok: false, field: null, message: 'We could not add that address. Check it and try again.' }
}

/**
 * Removes the home that findOrCreateHome created for a request that then failed. Does nothing (and
 * asks the database nothing) when the home already existed. The database deletes it only while it
 * is new, was created by this user and nothing references it. Never throws; true only when the
 * database answered that it deleted the row.
 */
export async function discardHome(deps: HomeDeps, home: { property: Property; created: boolean }): Promise<boolean> {
  if (!home.created) return false
  try {
    const { data, error } = await deps.service.rpc('discard_home', {
      p_property_id: home.property.id,
      p_user_id: deps.userId,
    })
    return !error && data === true
  } catch {
    return false
  }
}
