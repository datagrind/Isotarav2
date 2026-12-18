import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, daysFromNow, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const fx = new Fixtures(service)
let a: Awaited<ReturnType<Fixtures['user']>>
let b: Awaited<ReturnType<Fixtures['user']>>
let home: Record<string, any>

function newListing(user: { id: string }, overrides: Record<string, unknown> = {}) {
  return {
    short_id: shortId(),
    property_id: home.id,
    kind: 'rent',
    price_cents: 215000,
    title: 'Sunny two bedroom',
    description: 'Close to the park.',
    posted_by: user.id,
    ...overrides,
  }
}

before(async () => {
  a = await fx.user('a')
  b = await fx.user('b')
  home = await fx.property()
})

after(() => fx.cleanup())

describe('rls 03: listings', () => {
  test('5. user A creates a listing with a contact; user B cannot update, delete or read it', async () => {
    const created = await a.client.from('listings').insert(newListing(a)).select('*').single()
    assert.equal(created.error, null)
    const id = created.data!.id
    assert.equal(created.data!.status, 'active')
    assert.equal(created.data!.source, 'user')

    const contact = await a.client
      .from('listing_contacts')
      .insert({ listing_id: id, name: 'Alex', email: 'alex@example.test', phone: '555-0100' })
    assert.equal(contact.error, null)

    // A reads the contact; B sees nothing.
    const mine = await a.client.from('listing_contacts').select('*').eq('listing_id', id)
    assert.equal(mine.data?.length, 1)
    const theirs = await b.client.from('listing_contacts').select('*').eq('listing_id', id)
    assert.equal(theirs.error, null)
    assert.equal(theirs.data?.length, 0)

    // B cannot change or add a contact for A's listing.
    const edit = await b.client.from('listing_contacts').update({ name: 'Mallory' }).eq('listing_id', id).select()
    assert.ok(edit.error || (edit.data ?? []).length === 0)
    const forge = await b.client.from('listing_contacts').insert({ listing_id: id, name: 'Mallory', email: 'm@example.test' })
    assert.ok(forge.error)

    // B can see the public listing but cannot update or delete it.
    const seen = await b.client.from('listings').select('id').eq('id', id)
    assert.equal(seen.data?.length, 1)
    const update = await b.client.from('listings').update({ title: 'Hijacked' }).eq('id', id).select()
    assert.ok(update.error || (update.data ?? []).length === 0)
    const del = await b.client.from('listings').delete().eq('id', id).select()
    assert.ok(del.error || (del.data ?? []).length === 0)
    const check = await service.from('listings').select('title').eq('id', id).single()
    assert.equal(check.data?.title, 'Sunny two bedroom')

    // B cannot post a listing in A's name.
    const impersonate = await b.client.from('listings').insert(newListing(a))
    assert.ok(impersonate.error)

    // A pauses it: B no longer sees it, A still does.
    const pause = await a.client.from('listings').update({ status: 'paused' }).eq('id', id).select()
    assert.equal(pause.error, null)
    assert.equal(pause.data?.length, 1)
    const bAfter = await b.client.from('listings').select('id').eq('id', id)
    assert.equal(bAfter.data?.length, 0)
    const aAfter = await a.client.from('listings').select('id, status').eq('id', id)
    assert.equal(aAfter.data?.length, 1)
    assert.equal(aAfter.data?.[0].status, 'paused')
    const contactAfter = await b.client.from('listing_contacts').select('*').eq('listing_id', id)
    assert.equal(contactAfter.data?.length, 0)
  })

  test('6. a user can create a listing on a home whose ZIP is in no market, or in an inactive one', async () => {
    const inactive = await fx.market(false)
    const closedHome = await fx.property({ zip: inactive.zip, state: inactive.state, city: inactive.city, city_slug: inactive.city_slug })
    const closed = await a.client.from('listings').insert(newListing(a, { property_id: closedHome.id })).select('id').single()
    assert.equal(closed.error, null)

    const noMarketHome = await fx.property({ zip: '92101', state: 'CA', city: 'San Diego', city_slug: 'san-diego' })
    const open = await a.client.from('listings').insert(newListing(a, { property_id: noMarketHome.id })).select('id').single()
    assert.equal(open.error, null)
  })

  test('5. listing text and price limits are enforced by the database', async () => {
    const bad: Record<string, unknown>[] = [
      { price_cents: 0 },
      { price_cents: 100000000000 },
      { title: '' },
      { title: 'x'.repeat(121) },
      { description: '' },
      { description: 'x'.repeat(5001) },
      { kind: 'lease' },
      { short_id: 'ABCDEFGH' },
      { short_id: 'abc' },
      { unit_label: 'x'.repeat(61) },
    ]
    for (const override of bad) {
      const { error } = await a.client.from('listings').insert(newListing(a, override))
      assert.ok(error, `must reject ${JSON.stringify(override).slice(0, 60)}`)
    }
    const contact = await a.client.from('listings').insert(newListing(a)).select('id').single()
    assert.equal(contact.error, null)
    const noWay = await a.client.from('listing_contacts').insert({ listing_id: contact.data!.id, name: 'No contact way' })
    assert.ok(noWay.error, 'a contact needs an email or a phone')
  })

  test('6. a user cannot insert an isotara listing without the matching managed rental, and can with it', async () => {
    const ref = `isotara-${shortId()}`

    const without = await a.client.from('listings').insert(newListing(a, { source: 'isotara', source_ref: ref }))
    assert.equal(without.error?.code, '42501', 'no managed rental: rejected by row-level security')

    const rental = await service
      .from('managed_rentals')
      .insert({ owner_user_id: b.id, source_ref: ref, address_line: home.address_line, city: 'Citrus Heights', state: 'CA', zip: '95610', monthly_rent_cents: 200000 })
    assert.equal(rental.error, null)

    const wrongOwner = await a.client.from('listings').insert(newListing(a, { source: 'isotara', source_ref: ref }))
    assert.equal(wrongOwner.error?.code, '42501', 'a rental owned by someone else: rejected')

    const forgedUser = await a.client.from('listings').insert(newListing(a, { source: 'user', source_ref: ref }))
    assert.ok(forgedUser.error, 'a user listing may not carry a source_ref')

    const noRef = await b.client.from('listings').insert(newListing(b, { source: 'isotara', source_ref: null }))
    assert.ok(noRef.error, 'an isotara listing needs a source_ref')

    const elsewhere = await fx.property()
    const wrongHome = await b.client
      .from('listings')
      .insert(newListing(b, { source: 'isotara', source_ref: ref, property_id: elsewhere.id }))
    assert.equal(wrongHome.error?.code, '42501', 'a home that is not at the rental address: rejected')

    const asSale = await b.client.from('listings').insert(newListing(b, { source: 'isotara', source_ref: ref, kind: 'sale' }))
    assert.equal(asSale.error?.code, '23514', 'an isotara listing is always a rental')

    const ok = await b.client.from('listings').insert(newListing(b, { source: 'isotara', source_ref: ref })).select('*').single()
    assert.equal(ok.error, null)
    assert.equal(ok.data!.source, 'isotara')
    assert.equal(ok.data!.source_ref, ref)

    const toSale = await b.client.from('listings').update({ kind: 'sale' }).eq('id', ok.data!.id).select()
    assert.equal(toSale.error?.code, '23514', 'and cannot be turned into a sale listing afterwards')

    const twice = await b.client.from('listings').insert(newListing(b, { source: 'isotara', source_ref: ref }))
    assert.ok(twice.error, 'one listing per managed rental')
  })

  test('6. a managed rental in a ZIP that is in no market can be published too', async () => {
    const ref = `isotara-${shortId()}`
    const sd = await fx.property({ zip: '92101', state: 'CA', city: 'San Diego', city_slug: 'san-diego' })
    const rental = await service
      .from('managed_rentals')
      .insert({ owner_user_id: a.id, source_ref: ref, address_line: sd.address_line, city: 'San Diego', state: 'CA', zip: '92101', monthly_rent_cents: 250000 })
    assert.equal(rental.error, null)
    const ok = await a.client.from('listings').insert(newListing(a, { source: 'isotara', source_ref: ref, property_id: sd.id })).select('id').single()
    assert.equal(ok.error, null)
  })

  test('7. users cannot change posted_by, property_id, short_id, source or published_at', async () => {
    const created = await a.client.from('listings').insert(newListing(a)).select('*').single()
    assert.equal(created.error, null)
    const id = created.data!.id
    const other = await fx.property()

    const forbidden: Record<string, unknown>[] = [
      { posted_by: b.id },
      { property_id: other.id },
      { short_id: shortId() },
      { source: 'isotara' },
      { source_ref: 'x' },
      { published_at: daysFromNow(30) },
      { created_at: daysFromNow(-100) },
      { id: crypto.randomUUID() },
    ]
    for (const change of forbidden) {
      const { error } = await a.client.from('listings').update(change).eq('id', id)
      assert.ok(error, `must reject ${Object.keys(change)[0]}`)
    }
    const after = await service.from('listings').select('*').eq('id', id).single()
    assert.equal(after.data?.posted_by, a.id)
    assert.equal(after.data?.property_id, home.id)
    assert.equal(after.data?.short_id, created.data!.short_id)
    assert.equal(after.data?.source, 'user')
    assert.equal(after.data?.published_at, created.data!.published_at)

    // The allowed columns do work.
    const ok = await a.client
      .from('listings')
      .update({ title: 'Renamed', price_cents: 222200, beds: 2, baths: 1.5, sqft: 900, unit_label: 'B', description: 'New', available_on: '2027-02-01', kind: 'rent' })
      .eq('id', id)
      .select('title, price_cents')
      .single()
    assert.equal(ok.error, null)
    assert.equal(ok.data?.title, 'Renamed')
  })

  test('7. published_at is set by the database on insert, whatever the user sends', async () => {
    const created = await a.client
      .from('listings')
      .insert(newListing(a, { published_at: daysFromNow(-400) }))
    // published_at is not insertable by users at all.
    assert.ok(created.error)
    const plain = await a.client.from('listings').insert(newListing(a)).select('published_at').single()
    assert.equal(plain.error, null)
    assert.ok(Math.abs(Date.parse(plain.data!.published_at) - Date.now()) < 60_000)
  })

  test('8. expires_at is clamped to 60 days from now', async () => {
    const limit = Date.now() + 60 * 86_400_000
    const created = await a.client
      .from('listings')
      .insert(newListing(a, { expires_at: daysFromNow(365) }))
      .select('id, expires_at')
      .single()
    assert.equal(created.error, null)
    const stored = Date.parse(created.data!.expires_at)
    assert.ok(stored <= limit + 60_000 && stored >= limit - 60_000, `expires_at ${created.data!.expires_at}`)

    const shorter = await a.client.from('listings').insert(newListing(a, { expires_at: daysFromNow(10) })).select('id, expires_at').single()
    assert.equal(shorter.error, null)
    assert.ok(Math.abs(Date.parse(shorter.data!.expires_at) - (Date.now() + 10 * 86_400_000)) < 60_000)

    const renewed = await a.client
      .from('listings')
      .update({ expires_at: daysFromNow(500) })
      .eq('id', shorter.data!.id)
      .select('expires_at')
      .single()
    assert.equal(renewed.error, null)
    assert.ok(Date.parse(renewed.data!.expires_at) <= Date.now() + 60 * 86_400_000 + 60_000)
    assert.ok(Date.parse(renewed.data!.expires_at) > Date.now() + 59 * 86_400_000)
  })

  test('8. the 11th active listing is rejected; paused ones do not count; the service role is exempt', async () => {
    const c = await fx.user('c')
    const ids: string[] = []
    for (let i = 0; i < 10; i++) {
      const { data, error } = await c.client.from('listings').insert(newListing(c, { title: `Listing ${i}` })).select('id').single()
      assert.equal(error, null, `listing ${i + 1} must be accepted`)
      ids.push(data!.id)
    }
    const eleventh = await c.client.from('listings').insert(newListing(c, { title: 'Eleventh' }))
    assert.ok(eleventh.error, 'the 11th active listing must be rejected')
    assert.match(eleventh.error!.message, /at most 10/i)

    // Pausing one frees a slot; reactivating it when full is rejected again.
    const pause = await c.client.from('listings').update({ status: 'paused' }).eq('id', ids[0]).select()
    assert.equal(pause.error, null)
    const refill = await c.client.from('listings').insert(newListing(c, { title: 'Refill' })).select('id').single()
    assert.equal(refill.error, null)
    const reactivate = await c.client.from('listings').update({ status: 'active' }).eq('id', ids[0])
    assert.ok(reactivate.error, 'reactivating into a full account must be rejected')

    // An expired listing does not count either.
    await service.from('listings').update({ expires_at: daysFromNow(-1) }).eq('id', ids[1])
    const again = await c.client.from('listings').insert(newListing(c, { title: 'After expiry' })).select('id').single()
    assert.equal(again.error, null)

    // The service role is exempt.
    const svc = await service.from('listings').insert(newListing(c, { title: 'Service' }))
    assert.equal(svc.error, null)
  })
})
