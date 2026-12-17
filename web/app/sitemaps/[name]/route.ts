// One child sitemap: static.xml, landing.xml, listings-{n}.xml or properties-{n}.xml.
// Anything else, or a number past the last file, is a 404. Cached and revalidated hourly.
import { parseSitemapName, urlsetXml, type SitemapEntry } from '@/lib/listings/sitemap'
import { landingEntries, propertyEntries, staticEntries } from '@/components/listings/browse/sitemap-data'

export const revalidate = 3600
export const dynamicParams = true

// No file is built ahead of time (the data may not be reachable at build time); the first request
// builds a file and the result is then cached and revalidated hourly.
export function generateStaticParams() {
  return []
}

const XML = { 'Content-Type': 'application/xml; charset=utf-8' }

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  const parsed = parseSitemapName(name)
  if (!parsed) return new Response('Not found', { status: 404 })
  try {
    let entries: SitemapEntry[] | null
    if (parsed.type === 'static') entries = await staticEntries()
    else if (parsed.type === 'landing') entries = await landingEntries()
    else entries = await propertyEntries(parsed.type, parsed.n)
    if (!entries || (parsed.type === 'landing' && entries.length === 0)) {
      return new Response('Not found', { status: 404 })
    }
    return new Response(urlsetXml(entries), { headers: XML })
  } catch {
    return new Response('The sitemap is not available right now.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '300' },
    })
  }
}
