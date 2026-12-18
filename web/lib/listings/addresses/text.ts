// Reading what a visitor typed: the street-address box (house number first) and free search text
// with the place in it. Pure functions, no storage. ADDRESS_FILES.md section 7.

import { slugify } from '../slug.ts'
import { addressKey } from './key.ts'

/** Two-letter codes of the states, DC and the territories the address files may cover. */
export const STATE_CODES: ReadonlySet<string> = new Set(
  (
    'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND ' +
    'OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI UM'
  ).split(' '),
)

export const MAX_TEXT_LENGTH = 200
/** The longest city name (in words) searched for in free text. */
const MAX_CITY_WORDS = 6

export function normalizeState(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const state = value.trim().toUpperCase()
  return STATE_CODES.has(state) ? state : null
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** A slug as it appears in a URL: lower-case parts joined by single hyphens. */
export function isSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 120 && SLUG.test(value)
}

/** Five digits (surrounding white space allowed), else null. */
export function normalizeZip(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const zip = value.trim()
  return /^\d{5}$/.test(zip) ? zip : null
}

export interface TypedAddress {
  /** `addressKey(slugify(number))`. */
  numberKey: string
  /** Key of each finished word after the number, in order (words without letters or digits dropped). */
  completeKeys: string[]
  /** The word still being typed, as a plain slug and as a key; both '' when the last word is finished. */
  lastSlug: string
  lastKey: string
  /** The whole text as a plain slug (`7501-sunrise-bou`), to match a row's plain slug. */
  plain: string
}

/**
 * The street-address box: starts with the house number. null when the text does not start with a
 * word that has a digit. A trailing space means the last word is finished.
 */
export function parseTyped(text: string): TypedAddress | null {
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) return null
  const words = text.trim().split(/\s+/)
  const first = words[0] ?? ''
  if (!/\d/.test(first)) return null
  const numberSlug = slugify(first)
  if (numberSlug === '') return null
  const rest = words.slice(1)
  const finished = /\s$/.test(text)
  const done = finished ? rest : rest.slice(0, -1)
  const last = finished ? '' : (rest.at(-1) ?? '')
  const completeSlugs = done.map(slugify).filter((slug) => slug !== '')
  const lastSlug = slugify(last)
  return {
    numberKey: addressKey(numberSlug),
    completeKeys: completeSlugs.map(addressKey),
    lastSlug,
    lastKey: addressKey(lastSlug),
    plain: [numberSlug, ...completeSlugs, ...(lastSlug ? [lastSlug] : [])].join('-'),
  }
}

/** `{number key}-{word key}-…` of the finished part: what every key of a match starts with. */
export function keyPrefix(typed: TypedAddress): string {
  return [typed.numberKey, ...typed.completeKeys].join('-')
}

export interface SearchText {
  /** The street part when no city was found in it, as typed ("7501 sunrise blvd"). */
  street: string
  state: string | null
  zip: string | null
  /** The city when the text names it after a comma, as a slug. */
  commaCity: string | null
  /** Candidate city slugs from the last words of the street part, longest first, each with the street it leaves. */
  runs: { slug: string; street: string }[]
}

const ZIP_AT_END = /^(\d{5})(?:-\d{4})?$/

/**
 * Finds the place inside free text: a five-digit ZIP at the end; and/or a two-letter state at the
 * end (before the ZIP) preceded by a city, after a comma or as the longest run of words that is a
 * city slug of that state (the caller checks the candidates against the manifest). null when the
 * text has neither a ZIP nor a state at its end, or its street part does not start with a house number.
 */
export function parseSearch(q: string): SearchText | null {
  if (typeof q !== 'string' || q.length > MAX_TEXT_LENGTH) return null
  const segments = q
    .split(',')
    .map((segment) => segment.trim().split(/\s+/).filter(Boolean))
    .filter((words) => words.length > 0)
  const count = (): number => segments.reduce((sum, words) => sum + words.length, 0)
  const popWord = (): string => {
    const words = segments[segments.length - 1]
    const word = words.pop() as string
    if (words.length === 0) segments.pop()
    return word
  }
  if (count() < 2) return null

  let zip: string | null = null
  const lastWord = segments[segments.length - 1].at(-1) as string
  const zipMatch = ZIP_AT_END.exec(lastWord)
  if (zipMatch) {
    zip = zipMatch[1]
    popWord()
  }

  let state: string | null = null
  if (count() >= 2) {
    const candidate = segments[segments.length - 1].at(-1) as string
    if (/^[A-Za-z]{2}$/.test(candidate) && STATE_CODES.has(candidate.toUpperCase())) {
      state = candidate.toUpperCase()
      popWord()
    }
  }
  if (state === null && zip === null) return null
  if (count() === 0) return null

  let commaCity: string | null = null
  if (segments.length > 1) {
    commaCity = slugify((segments.pop() as string[]).join(' ')) || null
  }
  const streetWords = segments.flat()
  if (!/\d/.test(streetWords[0] ?? '')) return null
  const runs: { slug: string; street: string }[] = []
  if (commaCity === null) {
    for (let n = Math.min(MAX_CITY_WORDS, streetWords.length - 1); n >= 1; n--) {
      const slug = slugify(streetWords.slice(-n).join(' '))
      if (slug !== '') runs.push({ slug, street: streetWords.slice(0, -n).join(' ') })
    }
  }
  return { street: streetWords.join(' '), state, zip, commaCity, runs }
}
