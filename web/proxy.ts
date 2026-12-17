// Next.js 16 `proxy.ts` (the former middleware). It does two things:
//  1. refreshes the Supabase session cookie, only for the routes that have a signed-in side;
//  2. answers 400 to a path whose percent-encoding cannot be decoded (for example `/l/%E0%A4%A`),
//     which Next.js would otherwise answer with a bare 500.
// No URL of this site contains a percent sign, so the last matcher sends only such odd requests
// here. Ordinary public pages never pass through the proxy and stay static and cacheable.
import { NextResponse, type NextRequest } from 'next/server'
import { isDecodablePath } from './lib/listings/urls.ts'
import { updateSession } from './lib/supabase/proxy.ts'

const SESSION_ROUTES = /^\/(?:account|claim|auth)(?:\/|$)|^\/sign-(?:in|up)\/?$/

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (!isDecodablePath(pathname)) {
    return new NextResponse('Bad request', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
  if (SESSION_ROUTES.test(pathname)) return updateSession(request)
  return NextResponse.next()
}

export const config = {
  matcher: ['/account/:path*', '/claim/:path*', '/sign-in', '/sign-up', '/auth/:path*', '/(.*%.*)'],
}
