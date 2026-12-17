// The sitemap index. Next.js does not emit an index from sitemap.ts, so this is a route handler.
// Cached and revalidated hourly.
import { chunkName, sitemapIndexXml, type SitemapEntry } from '@/lib/listings/sitemap'
import { absoluteUrl } from '@/lib/listings/urls'
import { landingEntries, propertyFileCounts } from '@/components/listings/browse/sitemap-data'

export const revalidate = 3600

function child(name: string): SitemapEntry {
  return { loc: absoluteUrl(`/sitemaps/${name}`) }
}

export async function GET() {
  try {
    const [landing, files] = await Promise.all([landingEntries(), propertyFileCounts()])
    const entries: SitemapEntry[] = [child('static.xml')]
    if (landing.length > 0) entries.push(child('landing.xml'))
    for (let n = 1; n <= files.listings; n += 1) entries.push(child(chunkName('listings', n)))
    for (let n = 1; n <= files.properties; n += 1) entries.push(child(chunkName('properties', n)))
    return new Response(sitemapIndexXml(entries), {
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  } catch {
    return new Response('The sitemap is not available right now.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '300' },
    })
  }
}
