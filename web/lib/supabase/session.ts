// The signed-in user, for Server Components and Server Functions.

import { redirect } from 'next/navigation'
import { signInPath } from '../listings/urls.ts'
import { createServerSupabase } from './server.ts'

export type SessionUser = { id: string; email: string | null; name: string | null }

/**
 * The current user, from the verified JWT claims (`getClaims()` checks the signature, unlike
 * `getSession()`), or null when nobody is signed in.
 */
export async function getUser(): Promise<SessionUser | null> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (error || !claims?.sub) return null
  const metadata = (claims.user_metadata ?? {}) as Record<string, unknown>
  return {
    id: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    name: typeof metadata.name === 'string' && metadata.name !== '' ? metadata.name : null,
  }
}

/** The current user, or a redirect to the sign-in page that returns to `next` afterwards. */
export async function requireUser(next: string): Promise<SessionUser> {
  const user = await getUser()
  if (!user) redirect(signInPath(next))
  return user
}
