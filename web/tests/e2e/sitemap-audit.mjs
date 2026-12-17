// The sitemap audit shared by `sitemaps` (phase A) and `sitemaps-indexed` (phase B):
// the index and every child it lists are fetched, checked against the protocol rules, validated
// against the sitemaps.org schemas with xmllint, and every <loc> is fetched and compared.

import { canonicalLinks, locValues, metaValues } from './lib/html.mjs'
import { checkSitemapXml, xsdValidate } from './lib/sitemap.mjs'

export function pathOf(loc) {
  const url = new URL(loc)
  return url.pathname + url.search
}

/** `/ca/citrus-heights/7421-quillfeather-way` for a property row of sitemap_properties. */
export function propertyPathOf(row) {
  return `/${row.state.toLowerCase()}/${row.city_slug}/${row.address_slug}`
}

/**
 * @returns {Promise<{ files: { name: string, locs: string[] }[], locs: string[] }>}
 */
export async function auditSitemaps(ctx, t) {
  const index = await ctx.fetchPage('/sitemap.xml')
  t.check('/sitemap.xml answers 200', index.status === 200, `got ${index.status}`)
  t.check('/sitemap.xml content type is XML', /xml/.test(index.headers.get('content-type') ?? ''), index.headers.get('content-type'))
  t.results_(checkSitemapXml(index.html, 'index', { origin: ctx.siteUrl }), '/sitemap.xml: ')
  const indexXsd = xsdValidate(index.html, 'index')
  t.check('/sitemap.xml validates against siteindex.xsd (xmllint --schema)', indexXsd.ok, indexXsd.output)

  const files = []
  const allLocs = []
  for (const childLoc of locValues(index.html)) {
    const name = pathOf(childLoc)
    const child = await ctx.fetchPage(name)
    t.check(`${name} answers 200`, child.status === 200, `got ${child.status}`)
    t.check(`${name} content type is XML`, /xml/.test(child.headers.get('content-type') ?? ''), child.headers.get('content-type'))
    t.results_(checkSitemapXml(child.html, 'urlset', { origin: ctx.siteUrl }), `${name}: `)
    const xsd = xsdValidate(child.html, 'urlset')
    t.check(`${name} validates against sitemap.xsd (xmllint --schema)`, xsd.ok, xsd.output)
    const locs = locValues(child.html)
    files.push({ name: name.split('/').pop(), locs })
    allLocs.push(...locs)
  }
  const unique = new Set(allLocs)
  t.check('no URL appears in two sitemap files', unique.size === allLocs.length, `${allLocs.length - unique.size} repeated`)

  for (const loc of allLocs) {
    const pathname = pathOf(loc)
    const page = await ctx.cachedPage(pathname)
    t.check(`${pathname}: listed URL answers 200`, page.status === 200, `got ${page.status}`)
    if (page.status !== 200) continue
    const canonicals = canonicalLinks(page.html)
    t.check(`${pathname}: canonical equals the <loc>`, canonicals.length === 1 && canonicals[0] === loc, `canonical ${JSON.stringify(canonicals)} vs ${loc}`)
    const robots = metaValues(page.html, 'robots').join(', ')
    t.check(`${pathname}: no noindex`, !/noindex/i.test(robots), `robots meta "${robots}"`)
  }
  const forbidden = allLocs.filter((loc) => /^\/(search|l\/|account|claim|sign-in|sign-up|auth|styleguide)/.test(pathOf(loc)))
  t.check('no /search, /l/, /account, /claim, sign-in or style-guide URL is listed', forbidden.length === 0, forbidden.join(', '))
  return { files, locs: allLocs }
}
