// The site shell for the pages that are not public content: sign-in, sign-up, the claim flow and
// the account. Same header, skip link and footer as the public site. No city links in the footer:
// these pages are per-visitor and read nothing else.
import type { ReactNode } from 'react'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'

export function AccountShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="ls-skip" href="#main">
        Skip to main content
      </a>
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  )
}
