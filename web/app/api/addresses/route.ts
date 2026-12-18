// GET /api/addresses?q=7501 sunr&zip=95610 (or state=ca&city=citrus-heights, or place=Citrus Heights, CA)
// Suggests addresses from the address files while someone types. Addresses only: it never
// writes and never returns anything about listings, owners or accounts. Rate limited per visitor.
import { NextResponse } from 'next/server'
import { resolvePlace } from '@/components/listings/browse/search-plan'
import { trustedProxyHops } from '@/lib/listings/config'
import { suggestAddresses } from '@/lib/listings/addresses'
import { addressLimiter, answerHeaders, MAX_SUGGESTIONS, readSuggestQuery, shapeHits } from '@/lib/listings/address-api'
import { clientAddress } from '@/lib/listings/rate-limit'

export const dynamic = 'force-dynamic'

function answer(body: Record<string, unknown>, status = 200, retryAfterSeconds?: number) {
  return NextResponse.json(body, { status, headers: answerHeaders(status, retryAfterSeconds) })
}

export async function GET(request: Request) {
  const visitor = clientAddress(request.headers.get('x-forwarded-for'), trustedProxyHops())
  const verdict = addressLimiter.check(visitor)
  if (!verdict.ok) return answer({ hits: [], error: 'rate' }, 429, verdict.retryAfterSeconds)

  const query = readSuggestQuery(new URL(request.url).searchParams)
  if (!query) return answer({ hits: [] })
  try {
    let place: { zip: string } | { state: string; citySlug: string } | null
    if ('text' in query.place) {
      const found = await resolvePlace(query.place.text)
      place = found?.zip ? { zip: found.zip } : found?.citySlug ? { state: found.state, citySlug: found.citySlug } : null
    } else {
      place = query.place
    }
    if (!place) return answer({ hits: [] })
    return answer({ hits: shapeHits(await suggestAddresses(place, query.q, MAX_SUGGESTIONS)) })
  } catch {
    // AddressStoreError, or anything else: the visitor never sees the message.
    return answer({ hits: [], error: 'unavailable' }, 503)
  }
}
