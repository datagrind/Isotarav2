import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, TINY_PNG, anonClient, rand, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const anon = anonClient()
const fx = new Fixtures(service)
const BUCKET = 'listing-photos'
let a: Awaited<ReturnType<Fixtures['user']>>
let b: Awaited<ReturnType<Fixtures['user']>>
let home: Record<string, any>
let aListing: Record<string, any>
let bListing: Record<string, any>
let aClaim: Record<string, any>

const path = (userId: string, name = rand(10)) => `${userId}/${name}.png`

before(async () => {
  a = await fx.user('a')
  b = await fx.user('b')
  home = await fx.property()
  const home2 = await fx.property()
  const home3 = await fx.property()
  aListing = (await a.client.from('listings').insert({ short_id: shortId(), property_id: home.id, kind: 'rent', price_cents: 150000, title: 'A', description: 'A', posted_by: a.id }).select('*').single()).data
  bListing = (await b.client.from('listings').insert({ short_id: shortId(), property_id: home2.id, kind: 'rent', price_cents: 150000, title: 'B', description: 'B', posted_by: b.id }).select('*').single()).data
  aClaim = (await a.client.from('owner_claims').insert({ property_id: home3.id, user_id: a.id }).select('*').single()).data
  assert.ok(aListing && bListing && aClaim, 'fixtures')
})

after(() => fx.cleanup())

describe('rls 05: photo rows', () => {
  test('11. a user can add photo rows only for their own listing or claim, and only under their own folder', async () => {
    const own = await a.client.from('listing_photos').insert({ listing_id: aListing.id, storage_path: path(a.id), uploaded_by: a.id, alt: 'Front' }).select('*').single()
    assert.equal(own.error, null)
    const ownClaim = await a.client.from('listing_photos').insert({ claim_id: aClaim.id, storage_path: path(a.id), uploaded_by: a.id }).select('*').single()
    assert.equal(ownClaim.error, null)

    const rejected: [string, Record<string, unknown>][] = [
      ['someone else\'s listing', { listing_id: bListing.id, storage_path: path(a.id), uploaded_by: a.id }],
      ['someone else\'s claim', { claim_id: (await service.from('owner_claims').insert({ property_id: (await fx.property()).id, user_id: b.id }).select('id').single()).data!.id, storage_path: path(a.id), uploaded_by: a.id }],
      ['another user\'s folder', { listing_id: aListing.id, storage_path: path(b.id), uploaded_by: a.id }],
      ['no folder', { listing_id: aListing.id, storage_path: `${rand(10)}.png`, uploaded_by: a.id }],
      ['folder prefix without slash', { listing_id: aListing.id, storage_path: `${a.id}x/${rand(6)}.png`, uploaded_by: a.id }],
      ['uploaded_by someone else', { listing_id: aListing.id, storage_path: path(a.id), uploaded_by: b.id }],
      ['both parents', { listing_id: aListing.id, claim_id: aClaim.id, storage_path: path(a.id), uploaded_by: a.id }],
      ['no parent', { storage_path: path(a.id), uploaded_by: a.id }],
      ['same path twice', { listing_id: aListing.id, storage_path: own.data!.storage_path, uploaded_by: a.id }],
    ]
    for (const [label, row] of rejected) {
      const { error } = await a.client.from('listing_photos').insert(row)
      assert.ok(error, `must reject: ${label}`)
    }
  })

  test('11. anonymous sees photos of public listings only', async () => {
    const pausedHome = await fx.property()
    const paused = await fx.listing(pausedHome.id, a.id, { status: 'paused' })
    const expiredHome = await fx.property()
    const expired = await fx.listing(expiredHome.id, a.id, { expires_at: new Date(Date.now() - 86_400_000).toISOString() })
    const rows = await service
      .from('listing_photos')
      .insert([
        { listing_id: aListing.id, storage_path: path(a.id), uploaded_by: a.id },
        { listing_id: paused.id, storage_path: path(a.id), uploaded_by: a.id },
        { listing_id: expired.id, storage_path: path(a.id), uploaded_by: a.id },
      ])
      .select('id, listing_id')
    assert.equal(rows.error, null)

    const seen = await anon.from('listing_photos').select('id, listing_id').in('listing_id', [aListing.id, paused.id, expired.id])
    assert.equal(seen.error, null)
    assert.ok(seen.data!.every((row) => row.listing_id === aListing.id), 'only the public listing\'s photos')
    assert.ok(seen.data!.length >= 1)

    const stranger = await b.client.from('listing_photos').select('id').eq('listing_id', paused.id)
    assert.equal(stranger.data?.length, 0)
    // The poster sees their own photos on a paused listing.
    const mine = await a.client.from('listing_photos').select('id').eq('listing_id', paused.id)
    assert.equal(mine.data?.length, 1)
  })

  test('11. users can delete their own photo rows and not other users\'', async () => {
    const photo = await a.client.from('listing_photos').insert({ listing_id: aListing.id, storage_path: path(a.id), uploaded_by: a.id }).select('id').single()
    assert.equal(photo.error, null)
    const byB = await b.client.from('listing_photos').delete().eq('id', photo.data!.id).select()
    assert.ok(byB.error || (byB.data ?? []).length === 0)
    assert.equal((await service.from('listing_photos').select('id').eq('id', photo.data!.id)).data?.length, 1)
    const byA = await a.client.from('listing_photos').delete().eq('id', photo.data!.id).select()
    assert.equal(byA.error, null)
    assert.equal(byA.data?.length, 1)
  })

  test('11. an uploader can change alt text and order of their own photos, and nothing else', async () => {
    const photo = await a.client.from('listing_photos').insert({ listing_id: aListing.id, storage_path: path(a.id), uploaded_by: a.id }).select('*').single()
    assert.equal(photo.error, null)
    const claimPhoto = await a.client.from('listing_photos').insert({ claim_id: aClaim.id, storage_path: path(a.id), uploaded_by: a.id }).select('*').single()
    assert.equal(claimPhoto.error, null)

    for (const row of [photo.data!, claimPhoto.data!]) {
      const edited = await a.client.from('listing_photos').update({ alt: 'Kitchen with a window', sort: 3 }).eq('id', row.id).select('alt, sort')
      assert.equal(edited.error, null)
      assert.deepEqual(edited.data, [{ alt: 'Kitchen with a window', sort: 3 }])

      const byB = await b.client.from('listing_photos').update({ alt: 'Changed by someone else' }).eq('id', row.id).select()
      assert.ok(byB.error || (byB.data ?? []).length === 0, 'another user changes nothing')
    }

    const forbidden: Record<string, unknown>[] = [
      { storage_path: path(a.id) },
      { listing_id: bListing.id },
      { claim_id: aClaim.id },
      { uploaded_by: b.id },
    ]
    const photoId: string = photo.data!.id
    for (const change of forbidden) {
      const result: { error: { code?: string } | null } = await a.client.from('listing_photos').update(change).eq('id', photoId)
      assert.equal(result.error?.code, '42501', `must not be able to change ${Object.keys(change)[0]}`)
    }
    const tooLong = await a.client.from('listing_photos').update({ alt: 'x'.repeat(201) }).eq('id', photoId)
    assert.ok(tooLong.error, 'alt text is limited to 200 characters')

    const stored = await service.from('listing_photos').select('alt, sort, storage_path, listing_id, uploaded_by').eq('id', photo.data!.id).single()
    assert.deepEqual(stored.data, { alt: 'Kitchen with a window', sort: 3, storage_path: photo.data!.storage_path, listing_id: aListing.id, uploaded_by: a.id })
  })

  test('11. the 13th photo on a listing, and on a claim, is rejected', async () => {
    const c = await fx.user('c')
    const h1 = await fx.property()
    const h2 = await fx.property()
    const listing = await fx.listing(h1.id, c.id)
    const claim = (await c.client.from('owner_claims').insert({ property_id: h2.id, user_id: c.id }).select('id').single()).data!
    for (const [column, id] of [['listing_id', listing.id], ['claim_id', claim.id]] as const) {
      for (let i = 0; i < 12; i++) {
        const { error } = await c.client.from('listing_photos').insert({ [column]: id, storage_path: path(c.id), uploaded_by: c.id, sort: i })
        assert.equal(error, null, `${column} photo ${i + 1} must be accepted`)
      }
      const thirteenth = await c.client.from('listing_photos').insert({ [column]: id, storage_path: path(c.id), uploaded_by: c.id })
      assert.ok(thirteenth.error, `the 13th ${column} photo must be rejected`)
      assert.match(thirteenth.error!.message, /at most 12/i)
      const viaService = await service.from('listing_photos').insert({ [column]: id, storage_path: path(c.id), uploaded_by: c.id })
      assert.ok(viaService.error, 'the cap holds for the service role too')
    }
  })
})

describe('rls 05: storage bucket listing-photos', () => {
  test('12. the bucket exists, is public, limited to 8 MB and three image types', async () => {
    const { data, error } = await service.storage.getBucket(BUCKET)
    assert.equal(error, null)
    assert.equal(data?.public, true)
    assert.equal(data?.file_size_limit, 8 * 1024 * 1024)
    assert.deepEqual([...(data?.allowed_mime_types ?? [])].sort(), ['image/jpeg', 'image/png', 'image/webp'])
  })

  test('12. a user can upload to their own folder; the public URL then returns 200', async () => {
    const file = path(a.id, `up-${rand(6)}`)
    fx.storagePaths.push(file)
    const up = await a.client.storage.from(BUCKET).upload(file, TINY_PNG, { contentType: 'image/png' })
    assert.equal(up.error, null)
    const { publicUrl } = anon.storage.from(BUCKET).getPublicUrl(file).data
    const res = await fetch(publicUrl)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'image/png')
    // Anonymous has no write access to the same path.
    const overwrite = await anon.storage.from(BUCKET).upload(file, TINY_PNG, { contentType: 'image/png', upsert: true })
    assert.ok(overwrite.error)
  })

  test('12. a user cannot upload to another user\'s folder, or outside any folder', async () => {
    const intoB = await a.client.storage.from(BUCKET).upload(path(b.id), TINY_PNG, { contentType: 'image/png' })
    assert.ok(intoB.error)
    const root = await a.client.storage.from(BUCKET).upload(`${rand(8)}.png`, TINY_PNG, { contentType: 'image/png' })
    assert.ok(root.error)
    const sneaky = await a.client.storage.from(BUCKET).upload(`${a.id}/../${b.id}/${rand(6)}.png`, TINY_PNG, { contentType: 'image/png' })
    // Either rejected, or stored under a's own folder name; never under b's folder.
    if (!sneaky.error) fx.storagePaths.push(sneaky.data.path)
    const listing = await service.storage.from(BUCKET).list(b.id)
    assert.equal(listing.data?.length ?? 0, 0)
    const anonUp = await anon.storage.from(BUCKET).upload(path(a.id), TINY_PNG, { contentType: 'image/png' })
    assert.ok(anonUp.error)
  })

  test('12. a user cannot upload a disallowed MIME type or an oversize file', async () => {
    const text = await a.client.storage.from(BUCKET).upload(`${a.id}/${rand(6)}.txt`, Buffer.from('hello'), { contentType: 'text/plain' })
    assert.ok(text.error, 'text/plain rejected')
    const svg = await a.client.storage.from(BUCKET).upload(`${a.id}/${rand(6)}.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { contentType: 'image/svg+xml' })
    assert.ok(svg.error, 'svg rejected')
    const big = await a.client.storage.from(BUCKET).upload(`${a.id}/${rand(6)}.png`, Buffer.alloc(8 * 1024 * 1024 + 1024), { contentType: 'image/png' })
    assert.ok(big.error, 'over 8 MB rejected')
  })

  test('12. a user can delete their own object and not another user\'s', async () => {
    const mine = path(a.id, `del-${rand(6)}`)
    const theirs = path(b.id, `del-${rand(6)}`)
    fx.storagePaths.push(mine, theirs)
    assert.equal((await a.client.storage.from(BUCKET).upload(mine, TINY_PNG, { contentType: 'image/png' })).error, null)
    assert.equal((await b.client.storage.from(BUCKET).upload(theirs, TINY_PNG, { contentType: 'image/png' })).error, null)

    // A cannot delete B's object: the call may succeed with an empty result, but the file stays.
    await a.client.storage.from(BUCKET).remove([theirs])
    const stillThere = await fetch(anon.storage.from(BUCKET).getPublicUrl(theirs).data.publicUrl)
    assert.equal(stillThere.status, 200)
    await anon.storage.from(BUCKET).remove([mine])
    assert.equal((await fetch(anon.storage.from(BUCKET).getPublicUrl(mine).data.publicUrl)).status, 200, 'anonymous cannot delete')

    const removed = await a.client.storage.from(BUCKET).remove([mine])
    assert.equal(removed.error, null)
    assert.equal(removed.data?.length, 1)
    const gone = await fetch(anon.storage.from(BUCKET).getPublicUrl(mine).data.publicUrl)
    assert.notEqual(gone.status, 200)
  })
})
