// Real addresses for the checks: sampled at run time from the local address files (the helpers of
// tests/addresses/support.ts), then confirmed through the reader the site itself uses. No street
// address is written into a check.

import { DuckDBInstance } from '@duckdb/node-api'
import { addressKey, addressStoreConfigured, findAddress } from '../../../lib/listings/addresses/index.ts'
import { slugify } from '../../../lib/listings/slug.ts'
import { fixtureRoot, requireStateFiles, spelledOut } from '../../addresses/support.ts'
import { locValues } from './html.mjs'

export { addressKey, findAddress }

/** Fails with one clear line when the reader has no store to read (R2_ENDPOINT is set by `npm run verify`). */
export function requireStore() {
  if (!addressStoreConfigured()) {
    throw new Error('The reader has no address store: start the stand-in (npm run addresses:serve) and set R2_ENDPOINT and R2_BUCKET for this process')
  }
}

/**
 * Rows of one county file of California, in a pseudo-random order that depends on `seed`.
 * @returns {Promise<{ citySlug: string, key: string, addressSlug: string, number: string, street: string, zip: string }[]>}
 */
export async function sampleRows(fips, { citySlug, n = 60, seed, needTract = true } = {}) {
  const file = requireStateFiles(fixtureRoot(), 'CA').files.get(fips)
  if (!file) throw new Error(`No address file for county ${fips} in ${fixtureRoot()}`)
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  try {
    const where = ["zip <> ''", needTract ? "tract6 <> ''" : 'true', citySlug ? `k LIKE '${citySlug}/%'` : 'true'].join(' AND ')
    const result = await connection.runAndReadAll(
      `SELECT k, number, street, zip FROM read_parquet('${file}') WHERE ${where} ORDER BY hash(k || '${seed}'), k LIMIT ${n}`,
    )
    return result.getRowObjectsJson().map((row) => {
      const k = String(row.k)
      const slash = k.indexOf('/')
      return {
        citySlug: k.slice(0, slash),
        key: k.slice(slash + 1),
        addressSlug: slugify(`${row.number} ${row.street}`),
        number: String(row.number),
        street: String(row.street),
        zip: String(row.zip),
      }
    })
  } finally {
    connection.closeSync()
    instance.closeSync()
  }
}

/**
 * A real address of the county, confirmed by the reader (the reader finds it under the same slug,
 * with a ZIP and a tract) and not yet a row of `properties`. Returns the reader's hit.
 */
export async function pickAddress(ctx, fips, options) {
  requireStore()
  for (const row of await sampleRows(fips, options)) {
    const hit = await findAddress('CA', row.citySlug, row.addressSlug)
    if (!hit || hit.addressSlug !== row.addressSlug || !hit.zip || !hit.tractGeoid || hit.countyFips !== fips) continue
    const existing = await ctx.db.from('properties').select('id').eq('state', 'CA').eq('city_slug', hit.citySlug).eq('address_key', hit.key).limit(1)
    if (existing.error || existing.data.length > 0) continue
    return hit
  }
  throw new Error(`No usable address found in county ${fips}`)
}

/** `/ca/san-diego/123-main-st` */
export const barePath = (hit) => `/${hit.state.toLowerCase()}/${hit.citySlug}/${hit.addressSlug}`

/** The spelled-out slug of an address whose slug holds a short word of the pair table, or null. */
export function otherSpelling(hit) {
  return spelledOut(hit.addressSlug, hit.key, addressKey)
}

/** Every path listed in any sitemap file (the index and every file it lists are read). */
export async function sitemapPaths(ctx) {
  const index = await ctx.fetchPage('/sitemap.xml')
  const paths = new Set()
  for (const child of locValues(index.html)) {
    const page = await ctx.fetchPage(new URL(child).pathname)
    for (const loc of locValues(page.html)) paths.add(new URL(loc).pathname)
  }
  return paths
}
