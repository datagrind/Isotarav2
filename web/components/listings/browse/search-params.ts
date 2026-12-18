// Reads /search query parameters. Pure: never throws, ignores anything unknown or malformed.
import { LIMITS, PRICE_CENTS_MAX } from '@/lib/listings/config'
import type { ListingKind } from '@/lib/listings/types'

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
