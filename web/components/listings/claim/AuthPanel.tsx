'use client'
// Sign-up and sign-in: the legacy access panel (src/main.tsx) as a real form that posts to a server
// action, so it works without JavaScript. Tenant invitation and demo are dropped.
import Link from 'next/link'
import { useActionState } from 'react'
import { ArrowRight } from 'lucide-react'
import { signIn, signUp } from '@/lib/listings/actions/auth'
import type { FormState } from '@/lib/listings/types'
import { signInPath, signUpPath } from '@/lib/listings/urls'

const initial: FormState = { ok: false }

export function AuthPanel({
  mode,
  next,
  notice,
}: {
  mode: 'sign-in' | 'sign-up'
  /** Already passed through safeNext(). Undefined when the page was opened without one. */
  next?: string
  /** A message from a failed email confirmation link. */
  notice?: string
}) {
  const registering = mode === 'sign-up'
  const [state, action, pending] = useActionState(registering ? signUp : signIn, initial)
  const errors = state.errors ?? {}
  const values = state.values ?? {}

  if (registering && state.ok) {
    return (
      <div className="access ls-auth">
        <div className="access-panel stack">
          <h1>Check your email</h1>
          <p role="status">{state.message}</p>
          <Link href={signInPath(next)}>Back to sign in</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="access ls-auth">
      <div className="access-panel">
        <form action={action} className="stack" aria-labelledby="auth-title">
          <h1 id="auth-title">{registering ? 'Create your account' : 'Welcome back'}</h1>
          <input type="hidden" name="next" value={next ?? ''} />
          {notice && <p className="error" role="alert">{notice}</p>}
          {registering && (
            <div className="field">
              <label htmlFor="auth-name">Full name</label>
              <input
                id="auth-name"
                name="name"
                required
                autoComplete="name"
                maxLength={100}
                defaultValue={values.name ?? ''}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'auth-name-error' : undefined}
              />
              {errors.name && <p className="ls-field-error" id="auth-name-error">{errors.name}</p>}
            </div>
          )}
          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={values.email ?? ''}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? 'auth-email-error' : undefined}
            />
            {errors.email && <p className="ls-field-error" id="auth-email-error">{errors.email}</p>}
          </div>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              name="password"
              type="password"
              required
              minLength={registering ? 8 : undefined}
              autoComplete={registering ? 'new-password' : 'current-password'}
              enterKeyHint="done"
              aria-invalid={errors.password ? true : undefined}
              aria-describedby={[registering ? 'auth-password-hint' : '', errors.password ? 'auth-password-error' : '']
                .filter(Boolean)
                .join(' ') || undefined}
            />
            {registering && (
              <span className="muted" id="auth-password-hint">
                At least 8 characters.
              </span>
            )}
            {errors.password && <p className="ls-field-error" id="auth-password-error">{errors.password}</p>}
          </div>
          {state.message && !state.ok && (
            <p className="error" role="alert">
              {state.message}
            </p>
          )}
          <button className="btn primary" type="submit" disabled={pending}>
            {registering ? (pending ? 'Creating account…' : 'Create account') : pending ? 'Signing in…' : 'Sign in'}
            <ArrowRight aria-hidden="true" />
          </button>
          <Link href={registering ? signInPath(next) : signUpPath(next)}>
            {registering ? 'Already have an account? Sign in' : 'Create an account'}
          </Link>
        </form>
      </div>
    </div>
  )
}
