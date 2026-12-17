// One footer link per live city, read with the anonymous client (no cookies, so static pages stay
// static). Without a configured or reachable database the list is empty and the footer simply has
// no city column.
import { getActiveMarkets } from '@/lib/listings/queries'
import { cityPath } from '@/lib/listings/urls'
import { isSupabaseConfigured } from '@/lib/supabase/env'

export type CityLink = { href: string; label: string }

export async function footerCities(): Promise<CityLink[]> {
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
