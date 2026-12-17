// Sitemap rules. checkSitemapXml is pure (structure rules from the sitemaps.org protocol);
// xsdValidate runs the vendored schemas through xmllint (the real validation).

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { locValues } from './html.mjs'

export const XSD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fixtures/xsd')
export const NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9'
const MAX_URLS = 50_000
const MAX_BYTES = 50 * 1024 * 1024

/**
 * @param {string} xml
 * @param {'index' | 'urlset'} kind
 * @param {{ origin?: string }} [options] when given, every <loc> must be on this origin
 * @returns {{ code: string, ok: boolean, label: string, detail: string }[]}
 */
export function checkSitemapXml(xml, kind, options = {}) {
  const results = []
  const add = (code, ok, label, detail = '') => results.push({ code, ok: Boolean(ok), label, detail: ok ? '' : detail })
  const root = kind === 'index' ? 'sitemapindex' : 'urlset'
  add('declaration', /^<\?xml\s+version="1\.0"\s+encoding="UTF-8"\s*\?>/.test(xml), 'starts with an XML declaration (UTF-8)', 'missing or not UTF-8')
  add('root', new RegExp(`<${root}\\b`).test(xml) && new RegExp(`</${root}>\\s*$`).test(xml), `root element is <${root}>`, 'wrong or unclosed root element')
  add('namespace', xml.includes(`xmlns="${NAMESPACE}"`), 'declares the sitemaps.org 0.9 namespace', 'namespace missing')
  add('size', Buffer.byteLength(xml) <= MAX_BYTES, 'file is under 50 MB', 'too large')

  const locs = locValues(xml)
  add('has-locs', locs.length > 0, 'lists at least one <loc>', 'no <loc>')
  add('count', locs.length <= MAX_URLS, `at most ${MAX_URLS} URLs`, `${locs.length} URLs`)
  const relative = locs.filter((loc) => !/^https?:\/\/[^\s/]+/i.test(loc))
  add('loc-absolute', relative.length === 0, 'every <loc> is an absolute URL', `relative: ${relative.slice(0, 5).join(', ')}`)
  const duplicates = locs.filter((loc, index) => locs.indexOf(loc) !== index)
  add('loc-unique', duplicates.length === 0, 'every <loc> is unique', `duplicated: ${[...new Set(duplicates)].slice(0, 5).join(', ')}`)
  if (options.origin) {
    const foreign = locs.filter((loc) => {
      try {
        return new URL(loc).origin !== options.origin
      } catch {
        return true
      }
    })
    add('loc-origin', foreign.length === 0, `every <loc> is on ${options.origin}`, `elsewhere: ${foreign.slice(0, 5).join(', ')}`)
  }
  const plain = locs.filter((loc) => /[?#]/.test(loc) || /\s/.test(loc))
  add('loc-clean', plain.length === 0, 'no <loc> has a query string, fragment or space', plain.slice(0, 5).join(', '))
  if (kind === 'index') {
    const notXml = locs.filter((loc) => !/\.xml$/.test(loc))
    add('index-children', notXml.length === 0, 'the index lists only .xml files', notXml.slice(0, 5).join(', '))
  }
  return results
}

/** Validates a sitemap against the vendored sitemaps.org schema with xmllint. */
export function xsdValidate(xml, kind) {
  const schema = path.join(XSD_DIR, kind === 'index' ? 'siteindex.xsd' : 'sitemap.xsd')
  const run = spawnSync('xmllint', ['--noout', '--schema', schema, '-'], { input: xml, encoding: 'utf8' })
  if (run.error) return { ok: false, output: `xmllint could not run: ${run.error.message}` }
  return { ok: run.status === 0, output: `${run.stdout}${run.stderr}`.trim() }
}
