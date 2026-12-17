'use client'
// "Sign in" on the server and on first paint; "Account" once the browser shows a Supabase auth
// cookie. Reading document.cookie is the whole mechanism: no Supabase code, no request. The
// server snapshot is always "signed out", so hydration matches; React then swaps in the client
// snapshot. Public pages stay static because nothing here runs on the server per request.
import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { accountPath, signInPath } from '@/lib/listings/urls'

const AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/

function hasAuthCookie(): boolean {
  return document.cookie.split(';').some((part) => AUTH_COOKIE.test(part.split('=')[0].trim()))
}

const subscribe = () => () => {}

export function AccountLink() {
  const signedIn = useSyncExternalStore(subscribe, hasAuthCookie, () => false)
  return signedIn ? (
    <Link className="ls-navlink" href={accountPath} prefetch={false}>
      Account
    </Link>
  ) : (
    <Link className="ls-navlink" href={signInPath()} prefetch={false}>
      Sign in
    </Link>
  )
}
