// The site shell for the pages that are not public content: sign-in, sign-up, the claim flow and
// the account. Same header, skip link and footer (with its city links) as the public site.
import type { ReactNode } from 'react'
import { footerCities } from '@/components/site/footer-cities'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'

export async function AccountShell({ children }: { children: ReactNode }) {
  const cityLinks = await footerCities()
  return (
    <>
      <a className="ls-skip" href="#main">
        Skip to main content
      </a>
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter cityLinks={cityLinks} />
    </>
  )
}
