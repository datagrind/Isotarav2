// Service-role Supabase client: bypasses row-level security.
// This file has no framework imports so the import CLI, the seed script and the database tests
// can load it under plain Node. Application code imports `./service.ts` instead, which adds the
// server-only guard.

import { createClient } from '@supabase/supabase-js'
import { DB_SCHEMA } from '../listings/config.ts'
import { secretKey, supabaseUrl } from './env.ts'

export function createServiceClient() {
  return createClient(supabaseUrl(), secretKey(), {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/** A Supabase client whose default schema is `listings`. Every client in lib/supabase has this type. */
export type ListingsClient = ReturnType<typeof createServiceClient>
