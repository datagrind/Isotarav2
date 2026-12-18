// One footer link per city that has listings (and per active market), read with the anonymous
// client (no cookies, so static pages stay static). Without a configured or reachable database the
// list is empty and the footer simply has no city column.
import { browseCities } from '@/lib/listings/cities'
import { cityPath } from '@/lib/listings/urls'
import { isSupabaseConfigured } from '@/lib/supabase/env'

export type CityLink = { href: string; label: string }

export async function footerCities(): Promise<CityLink[]> {
  if (!isSupabaseConfigured()) return []
  try {
    return (await browseCities(12)).map((city) => ({ href: cityPath(city), label: `${city.city}, ${city.state}` }))
  } catch {
    return []
  }
}
