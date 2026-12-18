// checkRobotsTxt: the crawler rules the site must publish. Pure.

/** Parses the rules of the `User-agent: *` group and the Sitemap lines. */
export function parseRobots(text) {
  const allow = []
  const disallow = []
  const sitemaps = []
  let applies = false
  let sawAgent = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const field = line.slice(0, separator).trim().toLowerCase()
    const value = line.slice(separator + 1).trim()
    if (field === 'user-agent') {
      if (!sawAgent || !applies) applies = value === '*'
      sawAgent = true
    } else if (field === 'sitemap') sitemaps.push(value)
    else if (applies && field === 'allow') allow.push(value)
    else if (applies && field === 'disallow') disallow.push(value)
  }
  return { allow, disallow, sitemaps }
}

/** True when a path is blocked by the group (longest matching rule wins; Allow wins a tie). */
export function isBlocked(rules, path) {
  let best = { length: -1, allowed: true }
  for (const [list, allowed] of [[rules.disallow, false], [rules.allow, true]]) {
    for (const rule of list) {
      if (rule === '' || !path.startsWith(rule)) continue
      if (rule.length > best.length || (rule.length === best.length && allowed)) best = { length: rule.length, allowed }
    }
  }
  return !best.allowed
}

/**
 * @param {string} text robots.txt
 * @param {{ siteUrl: string }} options
 */
export function checkRobotsTxt(text, options) {
  const results = []
  const add = (code, ok, label, detail = '') => results.push({ code, ok: Boolean(ok), label, detail: ok ? '' : detail })
  const rules = parseRobots(text)
  add('group', rules.allow.length + rules.disallow.length > 0, 'has a User-agent: * group with rules', 'no rules for *')
  add('allow-root', !isBlocked(rules, '/'), 'allows /', `rules: ${JSON.stringify(rules)}`)
  for (const path of ['/account', '/claim/abc', '/sign-in', '/sign-up', '/auth/confirm', '/search', '/api/addresses', '/styleguide']) {
    add(`blocks:${path}`, isBlocked(rules, path), `disallows ${path}`, 'crawlers may fetch it')
  }
  for (const path of ['/l/seedr001', '/ca/citrus-heights', '/ca/citrus-heights/rentals', '/post', '/data-sources', '/sitemap.xml', '/sitemaps/static.xml']) {
    add(`allows:${path}`, !isBlocked(rules, path), `does not disallow ${path}`, 'crawlers are blocked from it')
  }
  const want = `${options.siteUrl}/sitemap.xml`
  add('sitemap-line', rules.sitemaps.includes(want), `names ${want} (absolute)`, `Sitemap lines: ${JSON.stringify(rules.sitemaps)}`)
  return results
}
