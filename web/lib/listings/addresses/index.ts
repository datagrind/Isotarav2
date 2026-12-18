// The address reader: finds one address, or suggests addresses while someone types, from the
// county files in the address bucket, by reading each file's footer once (cached) and one row
// group by range request. Contract: docs/listings/ADDRESS_FILES.md sections 5.6, 7 and 8.
// Server only. No Next.js import and no work at import time: a plain `node script.ts` can use it.

import { slugify } from '../slug.ts'
import { addressKey } from './key.ts'
import { groupFor, groupsFor, lowerBound, openFile, readRowGroup, resetFooters } from './parquet.ts'
import type { FileRow } from './parquet.ts'
import {
  addressStoreConfigured,
  addressStoreStats,
  AddressStoreError,
  currentPointer,
  currentRelease,
  loadIndexFile,
  loadManifest,
  loadZipFile,
  releasePrefix,
  resetAddressStoreStats,
  resetStoreCaches,
  withLimit,
} from './store.ts'
import type { Manifest, ZipEntry } from './store.ts'
import { isSlug, keyPrefix, normalizeState, normalizeZip, parseSearch, parseTyped } from './text.ts'
import type { TypedAddress } from './text.ts'

export { addressKey }
export { addressStoreConfigured, addressStoreStats, AddressStoreError, resetAddressStoreStats }

export interface AddressHit {
  state: string
  citySlug: string
  city: string
  countyFips: string
  /** 'Sacramento County' */
  county: string
  /** Address key, without the city. */
  key: string
  number: string
  street: string
  /** `${number} ${street}` */
  addressLine: string
  /** `slugify(addressLine)`: the URL slug of the bare page. */
  addressSlug: string
  /** '' when unknown. */
  zip: string
  /** Degrees. */
  lat: number
  lon: number
  units: number
  /** 11 digits, or null. */
  tractGeoid: string | null
  src: string
}

type SuggestPlace = { state: string; citySlug: string } | { zip: string }

/** Forget every cached value (pointer, manifests, ZIP files, footers). For tests and the benchmark. */
export function resetAddressStore(): void {
  resetStoreCaches()
  resetFooters()
}

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 50
/** A city that spans many counties is read in its biggest files only when suggesting. */
const MAX_SUGGEST_FILES = 12
const GROUPS_PER_FILE = 2

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)))
}

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}

function filePath(release: string, state: string, fips: string): string {
  return `${releasePrefix(release)}/state=${state}/county=${fips}/part-0.parquet`
}

function toHit(row: FileRow, state: string, manifest: Manifest, fips: string): AddressHit {
  const slash = row.k.indexOf('/')
  const citySlug = row.k.slice(0, slash)
  const addressLine = `${row.number} ${row.street}`
  return {
    state,
    citySlug,
    city: own(manifest.cities, citySlug)?.[0] ?? citySlug,
    countyFips: fips,
    county: own(manifest.counties, fips) ?? '',
    key: row.k.slice(slash + 1),
    number: row.number,
    street: row.street,
    addressLine,
    addressSlug: slugify(addressLine),
    zip: row.zip,
    lat: row.lat_e6 / 1e6,
    lon: row.lon_e6 / 1e6,
    units: row.units,
    tractGeoid: row.tract6 === '' ? null : `${fips}${row.tract6}`,
    src: row.src,
  }
}

/** Counties of a city, biggest first (ties: smaller code). */
function countiesOf(manifest: Manifest, citySlug: string): [string, number][] {
  const city = own(manifest.cities, citySlug)
  if (!city) return []
  return city[1].toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
}

/** Resolves with the first non-null answer; null when all are null; rejects when none hit and one failed. */
function firstHit<T>(jobs: Promise<T | null>[]): Promise<T | null> {
  return new Promise((resolve, reject) => {
    let pending = jobs.length
    let failure: unknown
    let failed = false
    if (pending === 0) resolve(null)
    for (const job of jobs) {
      job.then(
        (value) => {
          if (value !== null) resolve(value)
          else if (--pending === 0) failed ? reject(failure) : resolve(null)
        },
        (error: unknown) => {
          failed = true
          failure = error
          if (--pending === 0) reject(failure)
        },
      )
    }
  })
}

async function rowInFile(release: string, state: string, fips: string, key: string, signal: AbortSignal): Promise<FileRow | null> {
  const footer = await openFile(filePath(release, state, fips))
  if (!footer) return null
  const group = groupFor(footer, key)
  if (!group) return null
  const rows = await readRowGroup(footer, group, signal)
  const index = lowerBound(rows, key)
  return rows[index]?.k === key ? rows[index] : null
}

/**
 * One address of a city by its URL slug. null when the store is off, the state or city has no
 * files, or the address is not there. Throws AddressStoreError when the store cannot be read.
 */
export async function findAddress(state: string, citySlug: string, addressSlug: string): Promise<AddressHit | null> {
  const st = normalizeState(state)
  if (!st || !isSlug(citySlug) || !isSlug(addressSlug)) return null
  if (!addressStoreConfigured()) return null
  return withLimit(async (signal) => {
    const release = await currentRelease()
    if (!release) return null
    const manifest = await loadManifest(release, st)
    if (!manifest) return null
    const counties = countiesOf(manifest, citySlug)
    if (counties.length === 0) return null
    const key = `${citySlug}/${addressKey(addressSlug)}`
    const total = counties.reduce((sum, county) => sum + county[1], 0)
    const first = counties.filter((county, index) => index === 0 || county[1] * 10 >= total)
    const later = counties.filter((county) => !first.includes(county))
    for (const round of [first, later]) {
      if (round.length === 0) continue
      const found = await firstHit(
        round.map(async ([fips]) => {
          const row = await rowInFile(release, st, fips, key, signal)
          return row ? { row, fips } : null
        }),
      )
      if (found) return toHit(found.row, st, manifest, found.fips)
    }
    return null
  })
}

interface SuggestPlan {
  state: string
  manifest: Manifest
  release: string
  citySlugs: string[]
  zip: string | null
}

async function zipEntry(release: string, zip: string): Promise<ZipEntry | null> {
  const file = await loadZipFile(release, zip.slice(0, 3))
  return own(file ?? undefined, zip) ?? null
}

/** Rows of one county file that continue what was typed, in key order, at most `limit`. */
async function suggestInFile(
  release: string,
  state: string,
  fips: string,
  citySlug: string,
  typed: TypedAddress,
  zip: string | null,
  limit: number,
  signal: AbortSignal,
): Promise<FileRow[]> {
  const footer = await openFile(filePath(release, state, fips))
  if (!footer) return []
  const prefix = keyPrefix(typed)
  const from = `${citySlug}/${prefix}`
  const groups = groupsFor(footer, from, `${from}~`, GROUPS_PER_FILE)
  if (groups.length === 0) return []
  const read = await Promise.all(groups.map((group) => readRowGroup(footer, group, signal)))
  const rows = read.flat()
  const out: FileRow[] = []
  for (let i = lowerBound(rows, from); i < rows.length && out.length < limit; i++) {
    const row = rows[i]
    if (!row.k.startsWith(from)) break
    const after = row.k.slice(from.length)
    if (after !== '' && after[0] !== '-') continue
    if (typed.lastSlug !== '') {
      const tail = after.slice(1)
      const plain = slugify(`${row.number} ${row.street}`)
      if (!tail.startsWith(typed.lastKey) && !plain.startsWith(typed.plain)) continue
    }
    if (zip !== null && row.zip !== zip && row.zip !== '') continue
    out.push(row)
  }
  return out
}

async function suggestWith(plan: SuggestPlan, typed: TypedAddress, limit: number, signal: AbortSignal): Promise<AddressHit[]> {
  const wanted = typed.lastSlug === '' ? keyPrefix(typed) : `${keyPrefix(typed)}-${typed.lastKey}`
  const files: { fips: string; citySlug: string }[] = []
  for (const citySlug of plan.citySlugs) {
    for (const [fips] of countiesOf(plan.manifest, citySlug)) files.push({ fips, citySlug })
  }
  const results = await Promise.all(
    files
      .slice(0, MAX_SUGGEST_FILES)
      .map(async ({ fips, citySlug }) =>
        (await suggestInFile(plan.release, plan.state, fips, citySlug, typed, plan.zip, limit, signal)).map((row) => ({ row, fips })),
      ),
  )
  const merged = results.flat()
  const isExact = (row: FileRow): boolean => row.k.slice(row.k.indexOf('/') + 1) === wanted
  merged.sort((a, b) => {
    const exact = Number(isExact(b.row)) - Number(isExact(a.row))
    if (exact !== 0) return exact
    return a.row.k < b.row.k ? -1 : a.row.k > b.row.k ? 1 : 0
  })
  return merged.slice(0, limit).map(({ row, fips }) => toHit(row, plan.state, plan.manifest, fips))
}

/** The cities a ZIP is read in: its reference file's cities, then the manifest's, those the state has files for. */
function zipCitySlugs(entry: ZipEntry, manifest: Manifest, zip: string): string[] {
  const slugs = [...entry[3].map(([slug]) => slug), ...(own(manifest.zips, zip)?.[0] ?? [])]
  return [...new Set(slugs)].filter((slug) => own(manifest.cities, slug) !== undefined)
}

/**
 * Addresses of a place that continue what the visitor typed in the street-address box: the house
 * number first ("7501", "7501 sunr", "7501 Sunrise Bl"). A trailing space means the last word is
 * finished. In key order, at most `limit` (default 8). With a ZIP as the place, rows of the ZIP's
 * cities whose ZIP is that ZIP or empty.
 */
export async function suggestAddresses(place: SuggestPlace, text: string, limit?: number): Promise<AddressHit[]> {
  const typed = typeof text === 'string' ? parseTyped(text) : null
  if (!typed || typeof place !== 'object' || place === null) return []
  const max = clampLimit(limit)
  if ('zip' in place) {
    const zip = normalizeZip(place.zip)
    if (!zip || !addressStoreConfigured()) return []
    return withLimit(async (signal) => {
      const release = await currentRelease()
      if (!release) return []
      const entry = await zipEntry(release, zip)
      if (!entry) return []
      const manifest = await loadManifest(release, entry[0])
      if (!manifest) return []
      const plan = { state: entry[0], manifest, release, citySlugs: zipCitySlugs(entry, manifest, zip), zip }
      return suggestWith(plan, typed, max, signal)
    })
  }
  const state = normalizeState(place.state)
  if (!state || !isSlug(place.citySlug) || !addressStoreConfigured()) return []
  const citySlug = place.citySlug
  return withLimit(async (signal) => {
    const release = await currentRelease()
    if (!release) return []
    const manifest = await loadManifest(release, state)
    if (!manifest || own(manifest.cities, citySlug) === undefined) return []
    return suggestWith({ state, manifest, release, citySlugs: [citySlug], zip: null }, typed, max, signal)
  })
}

/**
 * Free text with the place in it: "7501 sunrise blvd 95610", "7501 Sunrise Blvd, Citrus Heights, CA",
 * "7501 sunrise blvd citrus heights ca 95610", "7501 sunrise blvd citrus heights ca". Returns the
 * place it understood and up to `limit` hits, an exact match first. No recognisable place gives
 * `{ place: null, hits: [] }`.
 */
export async function searchAddresses(
  q: string,
  limit?: number,
): Promise<{ place: { state: string; citySlug?: string; zip?: string } | null; hits: AddressHit[] }> {
  const none = { place: null, hits: [] as AddressHit[] }
  const parsed = typeof q === 'string' ? parseSearch(q) : null
  if (!parsed || !addressStoreConfigured()) return none
  const max = clampLimit(limit)
  const zip = parsed.zip
  return withLimit(async (signal) => {
    const release = await currentRelease()
    if (!release) return none
    const finish = async (
      state: string,
      manifest: Manifest,
      citySlugs: string[],
      street: string,
      filterZip: string | null,
      place: { state: string; citySlug?: string; zip?: string },
    ) => {
      const typed = parseTyped(street)
      if (!typed) return none
      const hits = await suggestWith({ state, manifest, release, citySlugs, zip: filterZip }, typed, max, signal)
      return { place, hits }
    }

    if (parsed.state !== null) {
      const manifest = await loadManifest(release, parsed.state)
      if (!manifest) return none
      const candidates = parsed.commaCity !== null ? [{ slug: parsed.commaCity, street: parsed.street }] : parsed.runs
      const found = candidates.find((candidate) => own(manifest.cities, candidate.slug) !== undefined)
      if (found) {
        const place: { state: string; citySlug?: string; zip?: string } = { state: parsed.state, citySlug: found.slug }
        if (zip) place.zip = zip
        return finish(parsed.state, manifest, [found.slug], found.street, zip, place)
      }
    }

    if (zip !== null) {
      const entry = await zipEntry(release, zip)
      if (!entry) return none
      const manifest = await loadManifest(release, entry[0])
      if (!manifest) return none
      const slugs = zipCitySlugs(entry, manifest, zip)
      let street = parsed.street
      let city: string | undefined
      if (parsed.commaCity !== null) {
        if (slugs.includes(parsed.commaCity)) city = parsed.commaCity
      } else {
        const run = parsed.runs.find((candidate) => slugs.includes(candidate.slug))
        if (run) {
          city = run.slug
          street = run.street
        }
      }
      const place: { state: string; citySlug?: string; zip?: string } = { state: entry[0], zip }
      if (city) place.citySlug = city
      return finish(entry[0], manifest, slugs, street, zip, place)
    }
    return none
  })
}

/** The city's display name and its address counts per county. null when unknown. */
export async function getCityInfo(
  state: string,
  citySlug: string,
): Promise<{ name: string; addresses: number; counties: { fips: string; name: string; addresses: number }[] } | null> {
  const st = normalizeState(state)
  if (!st || !isSlug(citySlug) || !addressStoreConfigured()) return null
  return withLimit(async () => {
    const release = await currentRelease()
    if (!release) return null
    const manifest = await loadManifest(release, st)
    const city = manifest ? own(manifest.cities, citySlug) : undefined
    if (!manifest || !city) return null
    const counties = city[1].map(([fips, addresses]) => ({ fips, name: own(manifest.counties, fips) ?? '', addresses }))
    return { name: city[0], addresses: counties.reduce((sum, county) => sum + county.addresses, 0), counties }
  })
}

/**
 * The ZIP reference (ADDRESS_FILES.md section 8): state, county and cities of a ZIP. null when
 * unknown. `cities` holds the reference's cities first, then the cities the address files use for
 * that ZIP (the files often name a neighbourhood or a neighbouring city where the reference names
 * the main one), so a caller that tries every city finds the same addresses a ZIP search does.
 */
export async function lookupZip(
  zip: string,
): Promise<{ zip: string; state: string; countyFips: string; county: string; cities: { slug: string; name: string }[] } | null> {
  const code = normalizeZip(zip)
  if (!code || !addressStoreConfigured()) return null
  return withLimit(async () => {
    const release = await currentRelease()
    if (!release) return null
    const entry = await zipEntry(release, code)
    if (!entry) return null
    const cities = entry[3].map(([slug, name]) => ({ slug, name }))
    const manifest = await loadManifest(release, entry[0])
    for (const slug of own(manifest?.zips, code)?.[0] ?? []) {
      const city = own(manifest?.cities, slug)
      if (city && !cities.some((known) => known.slug === slug)) cities.push({ slug, name: city[0] })
    }
    return { zip: code, state: entry[0], countyFips: entry[1], county: entry[2], cities }
  })
}

export interface AddressIndex {
  release: string
  builtAt: string
  addresses: number
  /** Source datasets with their licence tag, most addresses first, then by name. */
  sources: { name: string; license: string; addresses: number }[]
}

/**
 * The `index.json` of the current release (ADDRESS_FILES.md section 6): totals and the source
 * datasets with their licences. Cached per release. null when the store is off, there is no
 * release or the file is missing; throws AddressStoreError when the store cannot be read.
 */
export async function getAddressIndex(): Promise<AddressIndex | null> {
  if (!addressStoreConfigured()) return null
  return withLimit(async () => {
    const release = await currentRelease()
    if (!release) return null
    const file = await loadIndexFile(release)
    if (!file) return null
    const sources: AddressIndex['sources'] = []
    for (const [name, value] of Object.entries(file.sources ?? {})) {
      if (!Array.isArray(value) || typeof value[0] !== 'string' || typeof value[1] !== 'number') continue
      sources.push({ name, license: value[0], addresses: value[1] })
    }
    sources.sort((a, b) => b.addresses - a.addresses || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const total = file.totals?.addresses
    return {
      release: typeof file.release === 'string' ? file.release : release,
      builtAt: typeof file.built_at === 'string' ? file.built_at : '',
      addresses: typeof total === 'number' ? total : sources.reduce((sum, source) => sum + source.addresses, 0),
      sources,
    }
  })
}

/** The release and Census (ACS) year named by current.json. null when the store is off. */
export async function getDataPointer(): Promise<{ addresses: string | null; acs: string | null } | null> {
  if (!addressStoreConfigured()) return null
  return withLimit(async () => {
    const pointer = await currentPointer()
    return pointer ? { addresses: pointer.release, acs: pointer.acs } : null
  })
}
