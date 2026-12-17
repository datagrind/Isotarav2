import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AccountShell } from '@/components/listings/shared/AccountShell'

export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function ClaimLayout({ children }: { children: ReactNode }) {
  return <AccountShell>{children}</AccountShell>
}
