// The address suggestion endpoints (app/api/addresses): reading and checking the query
// parameters, shaping the answers, and the limiter every request is counted by. Pure: no
// Next.js import, so Node tests load it directly. The endpoints return addresses only.
import { isSlug, normalizeState, normalizeZip } from './addresses/text.ts'
import type { AddressHit } from './addresses/index.ts'
import { createRateLimiter } from './rate-limit.ts'

/** At most this many suggestions are returned. */
export const MAX_SUGGESTIONS = 8
export const MAX_QUERY_LENGTH = 100
export const MAX_PLACE_LENGTH = 60
/** The shortest typed text that is looked up. */
export const MIN_QUERY_LENGTH = 3

/** One limiter for both endpoints: every request counts, whatever it asks for. */
export const addressLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 })

export type ApiPlace = { zip: string } | { state: string; citySlug: string } | { text: string }

/**
 * The typed address text and the place it is searched in, read from the query string.
 * null when there is nothing to look up: no `q`, one that does not start with a digit or is
 * shorter than 3 characters, or no usable place. Takes the first usable place of `zip`,
 * `state` with `city`, and `place`.
 */
export function readSuggestQuery(params: URLSearchParams): { q: string; place: ApiPlace } | null {
  const q = (params.get('q') ?? '').replace(/\s+/g, ' ').trim()
  if (q.length < MIN_QUERY_LENGTH || q.length > MAX_QUERY_LENGTH || !/^[0-9]/.test(q)) return null
  const zip = normalizeZip(params.get('zip'))
  if (zip) return { q, place: { zip } }
  const state = normalizeState(params.get('state'))
  const city = (params.get('city') ?? '').trim().toLowerCase()
  if (state && isSlug(city)) return { q, place: { state, citySlug: city } }
  const text = (params.get('place') ?? '').replace(/\s+/g, ' ').trim()
  if (text && text.length <= MAX_PLACE_LENGTH) return { q, place: { text } }
  return null
}

export type ApiHit = { line: string; city: string; state: string; zip: string; path: string }

/** `/ca/citrus-heights/7501-sunrise-blvd`: the page of the address. */
function pathOf(hit: Pick<AddressHit, 'state' | 'citySlug' | 'addressSlug'>): string {
  return `/${hit.state.toLowerCase()}/${hit.citySlug}/${hit.addressSlug}`
}

/** The hits as the endpoint returns them: the address only, nothing else of the record. */
export function shapeHits(hits: AddressHit[]): ApiHit[] {
  return hits.slice(0, MAX_SUGGESTIONS).map((hit) => ({
    line: hit.addressLine,
    city: hit.city,
    state: hit.state,
    zip: hit.zip,
    path: pathOf(hit),
  }))
}

/** The answer of `/api/addresses/zip`: the ZIP's state and its cities (the reference's first). */
export function shapeZip(info: { zip: string; state: string; cities: { slug: string; name: string }[] }) {
  return { zip: info.zip, state: info.state, cities: info.cities.map((city) => ({ slug: city.slug, name: city.name })) }
}

/** Headers of every answer: a 200 may be kept by the visitor's browser for five minutes, anything else is not kept. */
export function answerHeaders(status: number, retryAfterSeconds?: number): Record<string, string> {
  const headers: Record<string, string> = {
    'Cache-Control': status === 200 ? 'private, max-age=300' : 'no-store',
    'X-Robots-Tag': 'noindex',
  }
  if (retryAfterSeconds !== undefined) headers['Retry-After'] = String(retryAfterSeconds)
  return headers
}
