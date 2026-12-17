'use server'
// Reveals a listing's contact details to a visitor. The details live in listing_contacts, which
// only the poster can read, so this action reads them with the service-role client, and only
// after checking that the listing is public. They are returned to the caller and never logged
// or written into a page's HTML.
import { headers } from 'next/headers'
import { trustedProxyHops } from '../config.ts'
import { clientAddress, createRateLimiter } from '../rate-limit.ts'
import { getListingByShortId } from '../queries.ts'
import { isShortId } from '../slug.ts'
import { createServiceClient } from '../../supabase/service.ts'

export type ContactState = {
  ok: boolean
  /** Which listing the result belongs to. */
  shortId?: string
  message?: string
  contact?: { name: string; email: string | null; phone: string | null }
}

const limiter = createRateLimiter({ limit: 10, windowMs: 10 * 60 * 1000 })

export async function revealContact(_prev: ContactState, form: FormData): Promise<ContactState> {
  const raw = form.get('short_id')
  const shortId = typeof raw === 'string' ? raw.trim() : ''
  if (!isShortId(shortId)) return { ok: false, message: 'This listing could not be found.' }

  // Counted per visitor address as our own proxy reports it, never as the client claims it.
  const address = clientAddress((await headers()).get('x-forwarded-for'), trustedProxyHops())
  const verdict = limiter.check(address)
  if (!verdict.ok) {
    const minutes = Math.max(1, Math.ceil(verdict.retryAfterSeconds / 60))
    return {
      ok: false,
      shortId,
      message: `You have asked to see a lot of contact details. Please try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    }
  }

  try {
    const listing = await getListingByShortId(shortId)
    if (!listing) return { ok: false, shortId, message: 'This listing is no longer available.' }
    const { data, error } = await createServiceClient()
      .from('listing_contacts')
      .select('name, email, phone')
      .eq('listing_id', listing.id)
      .limit(1)
    if (error) throw new Error('contact read failed')
    const row = (data ?? [])[0] as { name: string; email: string | null; phone: string | null } | undefined
    if (!row) return { ok: false, shortId, message: 'The poster has not added contact details.' }
    return { ok: true, shortId, contact: { name: row.name, email: row.email, phone: row.phone } }
  } catch {
    return { ok: false, shortId, message: 'Contact details could not be loaded. Please try again.' }
  }
}
