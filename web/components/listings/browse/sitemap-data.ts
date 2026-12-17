// What the sitemaps list. Server only; reads through lib/listings/queries.ts.
import { activeCities, cityCounts, combosWithListings } from './data'
import { SITEMAP_CHUNK, indexSample } from '@/lib/listings/config'
import { sitemapCounts, sitemapEntries } from '@/lib/listings/queries'
import { chunkCount, type SitemapEntry } from '@/lib/listings/sitemap'
import { absoluteUrl, cityPath, landingPath, postPath, propertyPath } from '@/lib/listings/urls'

/** The home page, the posting page and each live city page. */
export async function staticEntries(): Promise<SitemapEntry[]> {
  const cities = await activeCities()
  return [
    { loc: absoluteUrl('/') },
    { loc: absoluteUrl(postPath) },
    ...cities.map((market) => ({ loc: absoluteUrl(cityPath(market)) })),
  ]
}

/** Landing pages with at least one listing. Pages with none are left out (they are noindex). */
export async function landingEntries(): Promise<SitemapEntry[]> {
  const cities = await activeCities()
  const entries: SitemapEntry[] = []
  for (const market of cities) {
    const counts = await cityCounts(market.state, market.city_slug)
    for (const kind of ['rent', 'sale'] as const) {
      for (const { combo } of combosWithListings(kind, counts)) {
        entries.push({ loc: absoluteUrl(landingPath(market, combo)) })
      }
    }
  }
  return entries
}

export type PropertyFile = 'listings' | 'properties'

/** How many numbered files each property sitemap needs. */
export async function propertyFileCounts(): Promise<{ listings: number; properties: number }> {
  const counts = await sitemapCounts({ includeSample: indexSample() })
  return {
    listings: chunkCount(counts.withListing, SITEMAP_CHUNK),
    properties: chunkCount(counts.withoutListing, SITEMAP_CHUNK),
  }
}

/** The URLs of one numbered file (1-based), or null when the file does not exist. */
export async function propertyEntries(file: PropertyFile, n: number): Promise<SitemapEntry[] | null> {
  const files = await propertyFileCounts()
  if (n < 1 || n > files[file]) return null
  const rows = await sitemapEntries({
    hasListing: file === 'listings',
    includeSample: indexSample(),
    offset: (n - 1) * SITEMAP_CHUNK,
    limit: SITEMAP_CHUNK,
  })
  return rows.map((row) => ({ loc: absoluteUrl(propertyPath(row)), lastmod: row.lastmod }))
}
