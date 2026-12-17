import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AccountShell } from '@/components/listings/shared/AccountShell'

export const metadata: Metadata = { robots: { index: false, follow: false } }

// Each account page calls requireUser() itself: a layout does not re-render on navigation, so it
// is not the place to check who is signed in.
export default function AccountLayout({ children }: { children: ReactNode }) {
  return <AccountShell>{children}</AccountShell>
}
