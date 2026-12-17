// Small, dependency-free readers for the HTML the site serves. They work on the raw server
// response (no JavaScript), which is exactly what a search engine's first pass sees.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

/** Decodes the named and numeric character references React writes. */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[body] ?? whole
  })
}

const ATTRIBUTE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** The attributes of one start tag's text (`a="1" b`), decoded, keyed by lower-case name. */
export function parseAttributes(text) {
  const out = {}
  for (const match of text.matchAll(ATTRIBUTE)) {
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    out[match[1].toLowerCase()] = decodeEntities(value)
  }
  return out
}

/** Every `<name …>` start tag in the document, as an attribute map. */
export function startTags(html, name) {
  const pattern = new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi')
  return [...html.matchAll(pattern)].map((match) => parseAttributes(match[1].replace(/\/\s*$/, '')))
}

/** Content of every `<meta name|property=key content=…>`. */
export function metaValues(html, key) {
  return startTags(html, 'meta')
    .filter((attributes) => attributes.name === key || attributes.property === key)
    .map((attributes) => attributes.content ?? '')
}

/** The `href` of every `<link rel="canonical">`. */
export function canonicalLinks(html) {
  return startTags(html, 'link')
    .filter((attributes) => (attributes.rel ?? '').toLowerCase().split(/\s+/).includes('canonical'))
    .map((attributes) => attributes.href ?? '')
}

/** Raw text of every JSON-LD script. */
export function jsonLdScripts(html) {
  const out = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if ((parseAttributes(match[1]).type ?? '').toLowerCase() === 'application/ld+json') out.push(match[2])
  }
  return out
}

/** Removes scripts, styles and comments, turns tags into spaces, decodes entities, collapses whitespace. */
export function visibleText(html) {
  const withoutCode = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
  return decodeEntities(withoutCode.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** The text of every `<h1>`. */
export function h1Texts(html) {
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  return [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((match) => visibleText(match[1]))
}

/** The `<title>` text. */
export function titleText(html) {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  return match ? decodeEntities(match[1]).trim() : null
}

/** Every `<loc>` value in a sitemap, decoded. */
export function locValues(xml) {
  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map((match) => decodeEntities(match[1]).trim())
}
