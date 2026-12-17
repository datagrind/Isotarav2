// Supabase connection settings, read from the environment in one place.
// Plain TypeScript: Node (CLI, tests), the server and the browser can all import it.
// The NEXT_PUBLIC_ variables are written out literally so Next.js can inline them for the browser.

export class SupabaseConfigError extends Error {
  constructor(name: string) {
    super(`${name} is not set. Copy web/env.example to web/.env.local and fill it in.`)
    this.name = 'SupabaseConfigError'
  }
}

/** True when the public URL and publishable key are both present. */
export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
}

export function supabaseUrl(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!value) throw new SupabaseConfigError('NEXT_PUBLIC_SUPABASE_URL')
  return value.replace(/\/+$/, '')
}

/** Safe to ship to the browser. Row-level security decides what it can read. */
export function publishableKey(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!value) throw new SupabaseConfigError('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
  return value
}

/** Bypasses row-level security. Server and CLI only; never import this into client code. */
export function secretKey(): string {
  const value = process.env.SUPABASE_SECRET_KEY
  if (!value) throw new SupabaseConfigError('SUPABASE_SECRET_KEY')
  return value
}
