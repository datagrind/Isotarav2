// Test data the checks create with the service role, and the undo for each. Everything is
// invented and carries a random id, so the suite can run twice on one database.

import { randomId } from './harness.mjs'

const fail = (what, error) => {
  throw new Error(`${what}: ${error.message}`)
}

/** Inserts listings (service role) and removes them when the check ends. */
export async function insertListings(ctx, rows) {
  const expires = new Date(Date.now() + 50 * 86_400_000).toISOString()
  const full = rows.map((row) => ({
    short_id: randomId(8),
    status: 'active',
    kind: 'rent',
    price_cents: 250_000,
    description: 'Created by the verification suite.',
    source: 'user',
    expires_at: expires,
    ...row,
  }))
  const { data, error } = await ctx.db.from('listings').insert(full).select('id,short_id,property_id')
  if (error) fail('insert listings', error)
  ctx.onCleanup(async () => {
    await ctx.db.from('listings').delete().in('id', data.map((row) => row.id))
  })
  return data
}

/**
 * Removes a test user and everything they made: stored files, listings (with photos and
 * contacts), homes they added by posting or claiming, claims, and finally the account itself.
 * `who` is a user id or an email address (for users created in the browser). Errors are ignored.
 */
export function cleanupUser(ctx, who) {
  ctx.onCleanup(async () => {
    let id = who
    if (who.includes('@')) {
      id = undefined
      for (let page = 1; !id; page += 1) {
        const { data } = await ctx.admin.listUsers({ page, perPage: 200 })
        id = data?.users.find((user) => user.email === who)?.id
        if (!data || data.users.length < 200) break
      }
    }
    if (!id) return
    const listings = await ctx.db.from('listings').select('id').eq('posted_by', id)
    const ids = (listings.data ?? []).map((row) => row.id)
    if (ids.length) {
      await ctx.db.from('listing_contacts').delete().in('listing_id', ids)
      await ctx.db.from('listing_photos').delete().in('listing_id', ids)
      await ctx.db.from('listings').delete().in('id', ids)
    }
    await ctx.db.from('properties').delete().eq('created_by', id).in('source', ['user', 'overture'])
    const files = await ctx.db.storage.from('listing-photos').list(id, { limit: 200 })
    const paths = (files.data ?? []).map((file) => `${id}/${file.name}`)
    if (paths.length) await ctx.db.storage.from('listing-photos').remove(paths)
    await ctx.admin.deleteUser(id)
  })
}
