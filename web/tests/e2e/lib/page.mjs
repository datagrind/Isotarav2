// checkPageHtml: what every public page must carry in its server-rendered HTML.
// Pure: takes the raw HTML and what it should hold, returns one result per expectation.
// A result is { code, ok, label, detail }; `code` is stable so tests can name the exact failure.

import { canonicalLinks, h1Texts, jsonLdScripts, metaValues, titleText, visibleText } from './html.mjs'

const ABSOLUTE = /^https?:\/\/[^\s/]+/i

/**
 * @param {string} html
 * @param {{
 *   h1: string,
 *   canonical: string,
 *   ogUrl?: string,
 *   noindex: boolean,
 *   siteName?: string,
 *   verificationToken?: string,
 *   minJsonLd?: number,
 *   contains?: string[],
 *   notContains?: string[],
 * }} expected
 */
export function checkPageHtml(html, expected) {
  const results = []
  const add = (code, ok, label, detail = '') => results.push({ code, ok: Boolean(ok), label, detail: ok ? '' : detail })

  // Headings
  const h1 = h1Texts(html)
  add('h1-count', h1.length === 1, 'exactly one h1', `found ${h1.length}: ${JSON.stringify(h1)}`)
  add('h1-text', h1.length >= 1 && h1[0] === expected.h1, `h1 reads "${expected.h1}"`, `got ${JSON.stringify(h1[0] ?? null)}`)

  // Canonical
  const canonicals = canonicalLinks(html)
  add('canonical-present', canonicals.length === 1, 'one <link rel="canonical">', `found ${canonicals.length}`)
  const canonical = canonicals[0] ?? ''
  add('canonical-absolute', ABSOLUTE.test(canonical), 'canonical is an absolute URL', `got "${canonical}"`)
  add('canonical-value', canonical === expected.canonical, `canonical is ${expected.canonical}`, `got "${canonical}"`)

  // Open Graph and Twitter
  const one = (key) => metaValues(html, key)[0]
  const title = one('og:title')
  add('og-title', Boolean(title), 'og:title present', 'missing or empty')
  add('og-description', Boolean(one('og:description')), 'og:description present', 'missing or empty')
  const ogUrl = one('og:url')
  add('og-url-present', Boolean(ogUrl), 'og:url present', 'missing')
  add('og-url-value', ogUrl === (expected.ogUrl ?? expected.canonical), `og:url is ${expected.ogUrl ?? expected.canonical}`, `got "${ogUrl ?? ''}"`)
  const image = one('og:image')
  add('og-image', Boolean(image) && ABSOLUTE.test(image), 'og:image present and absolute', `got "${image ?? ''}"`)
  add('og-site-name', one('og:site_name') === (expected.siteName ?? 'Isotara'), `og:site_name is ${expected.siteName ?? 'Isotara'}`, `got "${one('og:site_name') ?? ''}"`)
  add('twitter-card', one('twitter:card') === 'summary_large_image', 'twitter:card is summary_large_image', `got "${one('twitter:card') ?? ''}"`)
  add('title', Boolean(titleText(html)), '<title> present', 'missing')

  // JSON-LD present (its content is checked by checkJsonLd)
  const blocks = jsonLdScripts(html)
  const minimum = expected.minJsonLd ?? 1
  add('jsonld-present', blocks.length >= minimum, `at least ${minimum} JSON-LD block`, `found ${blocks.length}`)

  // Search Console tag
  if (expected.verificationToken !== undefined) {
    const tags = metaValues(html, 'google-site-verification')
    add('verification-tag', tags.includes(expected.verificationToken), 'google-site-verification tag with the test token', `found ${JSON.stringify(tags)}`)
  }

  // Robots
  const robots = metaValues(html, 'robots').join(', ').toLowerCase()
  const noindex = /\bnoindex\b/.test(robots)
  if (expected.noindex) {
    add('noindex-present', noindex, 'carries noindex', `robots meta is "${robots}"`)
    add('noindex-follow', /\bfollow\b/.test(robots) || !noindex, 'noindex is paired with follow', `robots meta is "${robots}"`)
  } else {
    add('noindex-absent', !noindex, 'is indexable (no noindex)', `robots meta is "${robots}"`)
  }

  // Content
  const text = visibleText(html)
  for (const needle of expected.contains ?? []) {
    add(`contains:${needle}`, text.includes(needle), `shows "${needle}"`, 'not found in the visible text')
  }
  for (const needle of expected.notContains ?? []) {
    const leaked = html.includes(needle) || html.toLowerCase().includes(needle.toLowerCase())
    add(`absent:${needle}`, !leaked, `does not contain "${needle}" anywhere in the HTML`, 'found in the HTML')
  }
  return results
}
