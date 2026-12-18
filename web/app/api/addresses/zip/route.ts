// GET /api/addresses/zip?zip=95610: the state and the cities of a ZIP code, for the post form.
// Addresses and places only. Rate limited per visitor, with the suggestion endpoint's limiter.
import { NextResponse } from 'next/server'
import { trustedProxyHops } from '@/lib/listings/config'
import { lookupZip } from '@/lib/listings/addresses'
import { addressLimiter, answerHeaders, shapeZip } from '@/lib/listings/address-api'
import { clientAddress } from '@/lib/listings/rate-limit'

export const dynamic = 'force-dynamic'

function answer(body: Record<string, unknown>, status = 200, retryAfterSeconds?: number) {
  return NextResponse.json(body, { status, headers: answerHeaders(status, retryAfterSeconds) })
}

export async function GET(request: Request) {
  const visitor = clientAddress(request.headers.get('x-forwarded-for'), trustedProxyHops())
  const verdict = addressLimiter.check(visitor)
  if (!verdict.ok) return answer({ error: 'rate' }, 429, verdict.retryAfterSeconds)

  const zip = new URL(request.url).searchParams.get('zip')?.trim() ?? ''
  if (!/^[0-9]{5}$/.test(zip)) return answer({ error: 'unknown' }, 404)
  try {
    const info = await lookupZip(zip)
    if (!info) return answer({ error: 'unknown' }, 404)
    return answer(shapeZip(info))
  } catch {
    return answer({ error: 'unavailable' }, 503)
  }
}
