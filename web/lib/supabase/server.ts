// Supabase client for Server Components, Server Functions and Route Handlers. It carries the
// signed-in user's session from the request cookies, so row-level security applies as that user.
// Create one per request; never cache it at module level.

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { DB_SCHEMA } from '../listings/config.ts'
import { publishableKey, supabaseUrl } from './env.ts'
import type { ListingsClient } from './service-core.ts'

export async function createServerSupabase(): Promise<ListingsClient> {
  const cookieStore = await cookies()
  return createServerClient<any, typeof DB_SCHEMA>(supabaseUrl(), publishableKey(), {
    db: { schema: DB_SCHEMA },
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Called from a Server Component, where cookies are read-only. Safe to ignore: proxy.ts
          // refreshes the session and writes the cookies.
        }
      },
    },
  })
}
