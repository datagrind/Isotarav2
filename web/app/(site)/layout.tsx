// The shell of every public page. It must never read cookies, headers or search params:
// that would make every page below it dynamic. Nothing it renders does.
import type { ReactNode } from 'react'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'
import { getActiveMarkets } from '@/lib/listings/queries'
import { cityPath } from '@/lib/listings/urls'
import { isSupabaseConfigured } from '@/lib/supabase/env'

type CityLink = { href: string; label: string }

/**
 * One footer link per live city, read with the anonymous client (no cookies, so pages stay
 * static). A build or request without a reachable database still renders: the footer simply
 * has no city column.
 */
async function footerCities(): Promise<CityLink[]> {
  if (!isSupabaseConfigured()) return []
  try {
    const cities = new Map<string, CityLink>()
    for (const market of await getActiveMarkets()) {
      const href = cityPath(market)
      if (!cities.has(href)) cities.set(href, { href, label: `${market.city}, ${market.state}` })
    }
    return [...cities.values()].sort((a, b) => a.label.localeCompare(b.label))
  } catch {
    return []
  }
}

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
