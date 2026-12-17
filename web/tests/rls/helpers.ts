// Shared helpers for the database tests. They run against the local slot stack described in
// web/.env.local (node scripts/stack.mjs env --slot 1). Each test file creates its own fixtures
// (random names, so the suite can run repeatedly on a database that holds other data) and
// removes them in an `after` hook.

import { randomBytes, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { DB_SCHEMA, isLocalSupabase } from '../../lib/listings/config.ts'
import { publishableKey, supabaseUrl } from '../../lib/supabase/env.ts'
import { createServiceClient } from '../../lib/supabase/service-core.ts'
import type { ListingsClient } from '../../lib/supabase/service-core.ts'
import { createAnonClient } from '../../lib/supabase/anon.ts'

try {
  process.loadEnvFile(new URL('../../.env.local', import.meta.url))
} catch {
  // No .env.local: rely on the environment.
}

if (!isLocalSupabase()) {
  throw new Error('The database tests only run against a local Supabase stack (NEXT_PUBLIC_SUPABASE_URL must be 127.0.0.1).')
}

export const PASSWORD = 'rls-test-pass-1'

export function anonClient(): ListingsClient {
  return createAnonClient()
}

export function serviceClient(): ListingsClient {
  return createServiceClient()
}

/** A random lower-case alphanumeric string. */
export function rand(length = 8): string {
  return randomBytes(length).toString('hex').slice(0, length)
}

export function shortId(): string {
  return rand(8)
}

export type TestUser = { id: string; email: string; client: ListingsClient }

/** Creates a confirmed user with the auth admin API and signs it in with the publishable key. */
export async function createUser(service: ListingsClient, label = 'user'): Promise<TestUser> {
  const email = `rls-${label}-${rand(10)}@example.test`
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { name: `Test ${label}` },
  })
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`)
  const client = createClient(supabaseUrl(), publishableKey(), {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (signedIn.error) throw new Error(`signIn: ${signedIn.error.message}`)
  return { id: data.user.id, email, client }
}

/** Removes the rows and users a test file created, in dependency order. */
export class Fixtures {
  service: ListingsClient
  users: string[] = []
  propertyIds: string[] = []
  zips: string[] = []
  storagePaths: string[] = []

  constructor(service: ListingsClient) {
    this.service = service
  }

  async user(label?: string): Promise<TestUser> {
    const user = await createUser(this.service, label)
    this.users.push(user.id)
    return user
  }

  /** A home in 95610 (or the given ZIP) with an invented address. Returns the stored row. */
  async property(overrides: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const number = 1000 + Math.floor(Math.random() * 90000)
    const street = `${number} Quillfeather Way ${rand(4)}`
    const row = {
      zip: '95610',
      state: 'CA',
      city: 'Citrus Heights',
      city_slug: 'citrus-heights',
      address_line: street,
      address_slug: street.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      property_type: 'single_family',
      source: 'fixture',
      source_ref: `rls-${rand(12)}`,
      ...overrides,
    }
    const { data, error } = await this.service.from('properties').insert(row).select('*').single()
    if (error) throw new Error(`property fixture: ${error.message}`)
    this.propertyIds.push(data.id)
    return data
  }

  /** An active market in a made-up ZIP and city. */
  async market(active = true): Promise<Record<string, any>> {
    const zip = `9${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`
    const slug = `rls-${rand(8)}`
    const row = { zip, city: `Rls ${slug}`, city_slug: slug, state: 'ZZ', county: 'Test', active }
    const { error } = await this.service.from('markets').insert(row)
    if (error) throw new Error(`market fixture: ${error.message}`)
    this.zips.push(zip)
    return row
  }

  /** A listing inserted with the service role (bypasses every user rule). */
  async listing(propertyId: string, postedBy: string, overrides: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const row = {
      short_id: shortId(),
      property_id: propertyId,
      kind: 'rent',
      price_cents: 200000,
      title: 'Bright two bedroom',
      description: 'Fixture listing',
      posted_by: postedBy,
      ...overrides,
    }
    const { data, error } = await this.service.from('listings').insert(row).select('*').single()
    if (error) throw new Error(`listing fixture: ${error.message}`)
    return data
  }

  async cleanup(): Promise<void> {
    if (this.storagePaths.length) {
      await this.service.storage.from('listing-photos').remove(this.storagePaths)
    }
    // Listings, photos and claims cascade from properties and users.
    for (let i = 0; i < this.propertyIds.length; i += 200) {
      await this.service.from('properties').delete().in('id', this.propertyIds.slice(i, i + 200))
    }
    for (const zip of this.zips) await this.service.from('markets').delete().eq('zip', zip)
    for (const id of this.users) await this.service.auth.admin.deleteUser(id)
  }
}

/** A valid 1x1 PNG. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

export function uuid(): string {
  return randomUUID()
}

export function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString()
}
