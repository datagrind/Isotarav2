// The shell of every public page. It must never read cookies, headers or search params:
// that would make every page below it dynamic. Nothing it renders does.
import type { ReactNode } from 'react'
import { footerCities } from '@/components/site/footer-cities'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'

export default async function SiteLayout({ children }: { children: ReactNode }) {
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
