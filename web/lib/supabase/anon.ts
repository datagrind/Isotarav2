// Public, cookie-less Supabase client (publishable key, no session). For static public pages and
// sitemaps: row-level security applies as an anonymous visitor. Plain supabase-js, no Next.js
// imports, so Node scripts and tests can load it.

import { createClient } from '@supabase/supabase-js'
import { DB_SCHEMA } from '../listings/config.ts'
import { publishableKey, supabaseUrl } from './env.ts'
import type { ListingsClient } from './service-core.ts'

export function createAnonClient(): ListingsClient {
  return createClient(supabaseUrl(), publishableKey(), {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
