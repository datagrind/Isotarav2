// The ZIP reference of docs/listings/ADDRESS_FILES.md section 8: every ZIP area of the 2020 Census
// files plus every ZIP seen in the built address files, written as zips/zip3={NNN}.json.

import { readFileSync } from 'node:fs'
import { slugify } from '../../lib/listings/slug.ts'

const LOWER = [
  'city and borough', 'metropolitan government', 'metro government', 'unified government', 'consolidated government',
  'urban county', 'charter township', 'municipality', 'borough', 'village', 'township', 'town', 'city', 'plantation',
  'comunidad', 'zona urbana', 'corporation', 'gore', 'grant', 'location', 'purchase', 'precinct', 'district', 'barrio', 'barrio-pueblo',
]
const UPPER = ['CDP', 'CCD', 'UT']
const OVERRIDE: Record<string, string> = {
  'Urban Honolulu': 'Honolulu', 'Nashville-Davidson': 'Nashville', 'Louisville/Jefferson County': 'Louisville',
  'Lexington-Fayette': 'Lexington', 'Athens-Clarke County': 'Athens', 'Augusta-Richmond County': 'Augusta',
  'Macon-Bibb County': 'Macon', 'Boise City': 'Boise', 'Butte-Silver Bow': 'Butte', 'Anaconda-Deer Lodge County': 'Anaconda',
  'Cusseta-Chattahoochee County': 'Cusseta', 'Georgetown-Quitman County': 'Georgetown', 'Hartsville/Trousdale County': 'Hartsville',
  'Lynchburg, Moore County': 'Lynchburg', 'Islamorada, Village of Islands': 'Islamorada',
}

/** A Census place or county subdivision name as a city name: `Citrus Heights city` -> `Citrus Heights`. */
export function cleanCensusName(name: string): string {
  let n = name.trim().replace(/ \(balance\)$/, '')
  for (const suffix of [...LOWER, ...UPPER]) {
    if (n.endsWith(` ${suffix}`)) {
      n = n.slice(0, n.length - suffix.length - 1)
      break
    }
  }
  const inside = /^.*\(([^)]+)\)$/.exec(n)
  if (inside) n = inside[1]
  return (Object.hasOwn(OVERRIDE, n) ? OVERRIDE[n] : n).trim()
}

/** True when a cleaned Census name cannot be shown as a city. */
export function unusableCensusName(name: string): boolean {
  return (
    name === '' ||
    /\p{Nd}/u.test(name) ||
    name.startsWith('Unorganized') ||
    name.startsWith('County subdivisions not defined') ||
    slugify(name) === ''
  )
}

/** One state's view of a ZIP in the built address files. */
export interface ZipSeen {
  state: string
  rows: number
  county: string
  /** City slug, display name, addresses; at most 6. */
  keep: { slug: string; name: string; n: number }[]
}

export type ZipEntry = [state: string, county: string, countyName: string, cities: [slug: string, name: string][]]

interface RelRow {
  geoid: string
  name: string
  land: number
  water: number
  zipLand: number
}

function readRel(path: string, geoidColumn: string, nameColumn: string): Map<string, RelRow[]> {
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  const header = lines[0].split('|')
  const column = (name: string) => {
    const index = header.indexOf(name)
    if (index < 0) throw new Error(`${path}: column ${name} not found`)
    return index
  }
  const iZip = column('GEOID_ZCTA5_20')
  const iGeoid = column(geoidColumn)
  const iName = column(nameColumn)
  const iLand = column('AREALAND_PART')
  const iWater = column('AREAWATER_PART')
  const iZipLand = column('AREALAND_ZCTA5_20')
  const rows = new Map<string, RelRow[]>()
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === '') continue
    const f = lines[i].split('|')
    const zip = f[iZip]
    if (!zip || !f[iGeoid]) continue
    const row = { geoid: f[iGeoid], name: f[iName], land: Number(f[iLand] || 0), water: Number(f[iWater] || 0), zipLand: Number(f[iZipLand] || 0) }
    const list = rows.get(zip)
    if (list) list.push(row)
    else rows.set(zip, [row])
  }
  return rows
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export interface ZipReferenceInput {
  /** Directory with the three tab20_zcta520_*_natl.txt files. */
  censusDir: string
  /** ZIPs seen in the built files, per ZIP the entries of the states that have it. */
  seen: Map<string, ZipSeen[]>
  /** County code to full name, every county of the tract file. */
  countyNames: Map<string, string>
  /** State FIPS to postal code. */
  fipsToState: Map<string, string>
}

/** ZIP to its entry; the caller groups by the first three digits and writes the files. */
export function buildZipReference(input: ZipReferenceInput): Map<string, ZipEntry> {
  const relCounty = readRel(`${input.censusDir}/tab20_zcta520_county20_natl.txt`, 'GEOID_COUNTY_20', 'NAMELSAD_COUNTY_20')
  const relPlace = readRel(`${input.censusDir}/tab20_zcta520_place20_natl.txt`, 'GEOID_PLACE_20', 'NAMELSAD_PLACE_20')
  const relCousub = readRel(`${input.censusDir}/tab20_zcta520_cousub20_natl.txt`, 'GEOID_COUSUB_20', 'NAMELSAD_COUSUB_20')
  const reference = new Map<string, ZipEntry>()
  const zips = [...new Set([...relCounty.keys(), ...input.seen.keys()])].sort(byText)
  for (const zip of zips) {
    let census: [string, string, string] | null = null
    const counties = relCounty.get(zip)
    if (counties) {
      const best = [...counties].sort((a, b) => b.land - a.land || b.water - a.water || byText(a.geoid, b.geoid))[0]
      const state = input.fipsToState.get(best.geoid.slice(0, 2))
      if (state !== undefined) census = [state, best.geoid, best.name]
    }
    let state: string
    let countyCode: string
    let countyName: string
    let cities: [string, string][]
    const seen = input.seen.get(zip)
    if (seen) {
      const top = [...seen].sort((a, b) => b.rows - a.rows || byText(a.state, b.state))[0]
      state = top.state
      countyCode = top.county
      countyName = input.countyNames.get(top.county) as string
      cities = top.keep.map((c) => [c.slug, c.name])
    } else if (census) {
      ;[state, countyCode, countyName] = census
      cities = []
    } else {
      continue
    }
    const stateFips = countyCode.slice(0, 2)
    const places = (relPlace.get(zip) ?? [])
      .filter((r) => r.geoid.slice(0, 2) === stateFips)
      .sort((a, b) => b.land + b.water - (a.land + a.water) || byText(a.name, b.name))
    let candidates: string[] = []
    places.slice(0, 4).forEach((row, index) => {
      if (index === 0 || (row.zipLand > 0 && row.land >= 0.01 * row.zipLand)) candidates.push(cleanCensusName(row.name))
    })
    candidates = candidates.filter((c) => !unusableCensusName(c))
    if (candidates.length === 0) {
      const subs = (relCousub.get(zip) ?? [])
        .filter((r) => r.geoid.slice(0, 2) === stateFips)
        .sort((a, b) => b.land + b.water - (a.land + a.water) || byText(a.name, b.name))
      if (subs.length > 0) {
        const name = cleanCensusName(subs[0].name)
        if (!unusableCensusName(name)) candidates.push(name)
      }
    }
    const have = new Set(cities.map((c) => c[0]))
    for (const name of candidates) {
      const slug = slugify(name)
      if (!have.has(slug) && cities.length < 6) {
        cities.push([slug, name])
        have.add(slug)
      }
    }
    if (cities.length === 0) cities.push([slugify(countyName), countyName])
    reference.set(zip, [state, countyCode, countyName, cities])
  }
  return reference
}
