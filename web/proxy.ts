// Next.js 16 `proxy.ts` (the former middleware). It only refreshes the Supabase session cookie, and
// only for the routes that have a signed-in side. Public pages never pass through it, so they stay
// static and cacheable.
import type { NextRequest } from 'next/server'
import { updateSession } from './lib/supabase/proxy.ts'

export async function proxy(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  matcher: ['/account/:path*', '/claim/:path*', '/sign-in', '/sign-up', '/auth/:path*'],
}
