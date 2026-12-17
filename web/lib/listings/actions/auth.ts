'use server'
// Sign-up, sign-in and sign-out on Supabase Auth. The forms post here and work without JavaScript.
// Neither action ever says whether an email address is registered.

import { redirect } from 'next/navigation'
import { createServerSupabase } from '../../supabase/server.ts'
import { absoluteUrl, safeNext } from '../urls.ts'
import type { FormState } from '../types.ts'
import { formValues, validateSignIn, validateSignUp } from '../validation.ts'

const CHECK_EMAIL = 'Check your email to finish creating your account.'
const BAD_LOGIN = "That email and password don't match."

function nextOf(form: FormData): string {
  const value = form.get('next')
  return safeNext(typeof value === 'string' ? value : null)
}

/** The submitted values worth echoing back. Never the password. */
function echo(form: FormData, keys: string[]): Record<string, string> {
  const all = formValues(form)
  return Object.fromEntries(keys.map((key) => [key, all[key] ?? '']))
}

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const next = nextOf(form)
  const values = echo(form, ['name', 'email'])
  const checked = validateSignUp(formValues(form))
  if (!checked.ok) return { ok: false, errors: checked.errors, values }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.signUp({
    email: checked.value.email,
    password: checked.value.password,
    options: {
      data: { name: checked.value.name },
      emailRedirectTo: absoluteUrl(`/auth/confirm?next=${encodeURIComponent(next)}`),
    },
  })

  if (error) {
    // An address that is already registered gets the same answer as a new one.
    if (error.code === 'user_already_exists' || error.code === 'email_exists') {
      return { ok: true, message: CHECK_EMAIL, values: { email: checked.value.email } }
    }
    if (error.code === 'weak_password') {
      return { ok: false, errors: { password: 'Choose a stronger password.' }, values }
    }
    if (error.code === 'over_request_rate_limit' || error.code === 'over_email_send_rate_limit') {
      return { ok: false, message: 'Too many attempts. Wait a few minutes and try again.', values }
    }
    return { ok: false, message: 'We could not create your account. Check your details and try again.', values }
  }

  // Email confirmation off (the local stack): a session came back, so the visitor is signed in.
  if (data.session) redirect(next)
  return { ok: true, message: CHECK_EMAIL, values: { email: checked.value.email } }
}

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const next = nextOf(form)
  const values = echo(form, ['email'])
  const checked = validateSignIn(formValues(form))
  if (!checked.ok) return { ok: false, errors: checked.errors, values }

  const supabase = await createServerSupabase()
  const { error } = await supabase.auth.signInWithPassword({
    email: checked.value.email,
    password: checked.value.password,
  })
  // Wrong password, unknown email and unconfirmed email all read the same.
  if (error) return { ok: false, message: BAD_LOGIN, values }
  redirect(next)
}

/** Posted from a form button: there is no GET sign-out. */
export async function signOut(): Promise<void> {
  const supabase = await createServerSupabase()
  await supabase.auth.signOut()
  redirect('/')
}
