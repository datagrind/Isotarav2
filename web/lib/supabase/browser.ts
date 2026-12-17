// Supabase client for Client Components (photo upload, header account state). One instance per page.

import { createBrowserClient } from '@supabase/ssr'
import { DB_SCHEMA } from '../listings/config.ts'
import { publishableKey, supabaseUrl } from './env.ts'
import type { ListingsClient } from './service-core.ts'

export function createBrowserSupabase(): ListingsClient {
  return createBrowserClient<any, typeof DB_SCHEMA>(supabaseUrl(), publishableKey(), {
    db: { schema: DB_SCHEMA },
    isSingleton: true,
  })
}
