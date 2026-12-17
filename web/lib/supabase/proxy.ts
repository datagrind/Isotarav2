// Session refresh for Next.js 16's `proxy.ts` file convention. The root proxy.ts calls
// updateSession() for the routes that need a session. It refreshes an expiring token and writes
// the new cookies to both the request (so Server Components see them) and the response.
// Keep `getClaims()` directly after creating the client: anything between them can lose sessions.

import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { DB_SCHEMA } from '../listings/config.ts'
import { isSupabaseConfigured, publishableKey, supabaseUrl } from './env.ts'

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request })
  if (!isSupabaseConfigured()) return response

  const supabase = createServerClient<any, typeof DB_SCHEMA>(supabaseUrl(), publishableKey(), {
    db: { schema: DB_SCHEMA },
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        // Cache headers keep a CDN from caching a response that carries a user's cookies.
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value))
      },
    },
  })

  // Validates the JWT and refreshes the session when it is about to expire.
  await supabase.auth.getClaims()

  return response
}
