// Pure helpers for the XML sitemaps (sitemaps.org protocol 0.9). No framework imports: the
// route handlers and the unit tests both load this file.

const NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9'

export type SitemapEntry = { loc: string; lastmod?: string }

/** The only five characters XML text needs escaped. Control characters XML forbids are dropped. */
export function xmlEscape(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * A W3C datetime (`2026-12-17T03:00:00Z`) from a date, an ISO string or the text Postgres writes
 * for a timestamptz. Returns undefined when the value is not a date, so a bad value is left out
 * rather than breaking the whole file.
 */
export function lastmodValue(value: string | Date | null | undefined): string | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function entryXml(tag: 'url' | 'sitemap', entry: SitemapEntry): string {
  const lastmod = lastmodValue(entry.lastmod)
  return `<${tag}><loc>${xmlEscape(entry.loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</${tag}>`
}

/** `<urlset>` for up to 50,000 URLs. */
export function urlsetXml(entries: SitemapEntry[]): string {
  const body = entries.map((entry) => entryXml('url', entry)).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="${NAMESPACE}">\n${body}${body ? '\n' : ''}</urlset>\n`
}

/** `<sitemapindex>` that lists child sitemap files. */
export function sitemapIndexXml(entries: SitemapEntry[]): string {
  const body = entries.map((entry) => entryXml('sitemap', entry)).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="${NAMESPACE}">\n${body}${body ? '\n' : ''}</sitemapindex>\n`
}

/** How many files of `size` URLs hold `total` URLs. Zero when there is nothing to list. */
export function chunkCount(total: number, size: number): number {
  if (!(total > 0) || !(size > 0)) return 0
  return Math.ceil(total / size)
}

export type SitemapName =
  | { type: 'static' }
  | { type: 'landing' }
  | { type: 'listings'; n: number }
  | { type: 'properties'; n: number }

/** `static.xml`, `landing.xml`, `listings-3.xml`, `properties-1.xml`. Anything else is null. */
export function parseSitemapName(name: string): SitemapName | null {
  if (name === 'static.xml') return { type: 'static' }
  if (name === 'landing.xml') return { type: 'landing' }
  const match = /^(listings|properties)-([1-9][0-9]{0,5})\.xml$/.exec(name)
  if (!match) return null
  return { type: match[1] as 'listings' | 'properties', n: Number(match[2]) }
}

/** The file name of one numbered child sitemap. */
export function chunkName(type: 'listings' | 'properties', n: number): string {
  return `${type}-${n}.xml`
}
