import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, anonClient, daysFromNow, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const anon = anonClient()
const fx = new Fixtures(service)

let owner: Awaited<ReturnType<Fixtures['user']>>
let property: Record<string, any>
let listings: Record<string, Record<string, any>> = {}

before(async () => {
  owner = await fx.user('owner')
  property = await fx.property({ beds: 3, baths: 2, sqft: 1500 })
  await service.from('property_sales').insert({
    property_id: property.id,
    sale_date: '2019-05-01',
    price_cents: 41500000,
    source: 'fixture',
  })
  listings.active = await fx.listing(property.id, owner.id, { title: 'Active', price_cents: 210000 })
  listings.override = await fx.listing(property.id, owner.id, {
    title: 'Override',
    price_cents: 250000,
    beds: 4,
    baths: 3.5,
    sqft: 1800,
  })
  listings.paused = await fx.listing(property.id, owner.id, { title: 'Paused', status: 'paused' })
  listings.closed = await fx.listing(property.id, owner.id, { title: 'Closed', status: 'closed' })
  listings.expired = await fx.listing(property.id, owner.id, { title: 'Expired', expires_at: daysFromNow(-1) })

  // Two photos on the active listing; the second one inserted has the lower sort, so it is the cover.
  await service.from('listing_photos').insert([
    { listing_id: listings.active.id, storage_path: `${owner.id}/${shortId()}-b.png`, sort: 2, uploaded_by: owner.id },
    { listing_id: listings.active.id, storage_path: `${owner.id}/${shortId()}-a.png`, sort: 1, uploaded_by: owner.id },
  ])
  // A photo on the paused listing must stay hidden.
  await service.from('listing_photos').insert({
    listing_id: listings.paused.id,
    storage_path: `${owner.id}/${shortId()}-p.png`,
    uploaded_by: owner.id,
  })
  await service.from('listing_contacts').insert({ listing_id: listings.active.id, name: 'Casey', email: 'casey@example.test' })
})

after(() => fx.cleanup())

describe('rls 01: anonymous visitors', () => {
  test('1. anonymous can read markets, properties and property_sales', async () => {
    const markets = await anon.from('markets').select('zip, active').eq('zip', '95610')
    assert.equal(markets.error, null)
    assert.equal(markets.data?.length, 1)

    const props = await anon.from('properties').select('id, address_line').eq('id', property.id)
    assert.equal(props.error, null)
    assert.equal(props.data?.length, 1)

    const sales = await anon.from('property_sales').select('id').eq('property_id', property.id)
    assert.equal(sales.error, null)
    assert.equal(sales.data?.length, 1)
  })

  test('1. anonymous cannot insert, update or delete in any listings table', async () => {
    const tables = [
      'markets', 'properties', 'property_sales', 'import_runs', 'listings', 'listing_contacts',
      'listing_photos', 'owner_claims', 'property_owner_details', 'managed_rentals',
    ]
    for (const table of tables) {
      const insert = await anon.from(table).insert({})
      assert.ok(insert.error, `anon insert into ${table} must fail`)
      const update = await anon.from(table).update({ updated_at: new Date().toISOString() }).not('id', 'is', null).select()
      assert.ok(update.error || (update.data ?? []).length === 0, `anon update on ${table} must change nothing`)
      const del = await anon.from(table).delete().not('id', 'is', null).select()
      assert.ok(del.error || (del.data ?? []).length === 0, `anon delete on ${table} must change nothing`)
    }
    // Stronger, on rows that exist and are readable: nothing changes.
    const prop = await anon.from('properties').update({ address_line: 'Hacked' }).eq('id', property.id).select()
    assert.ok(prop.error || (prop.data ?? []).length === 0)
    const act = await anon.from('listings').update({ title: 'Hacked' }).eq('id', listings.active.id).select()
    assert.ok(act.error || (act.data ?? []).length === 0)
    const { data } = await service.from('listings').select('title').eq('id', listings.active.id).single()
    assert.equal(data?.title, 'Active')
    const after = await service.from('properties').select('address_line').eq('id', property.id).single()
    assert.equal(after.data?.address_line, property.address_line)
  })

  test('2. anonymous gets nothing from listing_contacts, owner_claims, managed_rentals, import_runs', async () => {
    await service.from('import_runs').insert({ adapter: 'rls-fixture', zip: '95610' })
    try {
      for (const table of ['listing_contacts', 'owner_claims', 'managed_rentals', 'import_runs']) {
        const { data, error } = await anon.from(table).select('*')
        assert.ok(error || (data ?? []).length === 0, `anon must not read ${table}`)
      }
      // The service role does see the contact row, so the empty result above is not an empty table.
      const contact = await service.from('listing_contacts').select('listing_id').eq('listing_id', listings.active.id)
      assert.equal(contact.data?.length, 1)
    } finally {
      await service.from('import_runs').delete().eq('adapter', 'rls-fixture')
    }
  })

  test('2. anonymous gets nothing from property_owner_details that are not visible', async () => {
    const claimant = await fx.user('claimant')
    const home = await fx.property()
    const claim = await service.from('owner_claims').insert({ property_id: home.id, user_id: claimant.id }).select().single()
    assert.equal(claim.error, null)
    const details = await service
      .from('property_owner_details')
      .insert({ claim_id: claim.data!.id, description: 'Private until verified' })
      .select()
      .single()
    assert.equal(details.error, null)
    assert.equal(details.data!.visible, false)
    const { data, error } = await anon.from('property_owner_details').select('*').eq('claim_id', claim.data!.id)
    assert.equal(error, null)
    assert.equal(data?.length, 0)
  })

  test('3. anonymous sees a listing only while it is active and unexpired (table and view)', async () => {
    const table = await anon
      .from('listings')
      .select('id, status, title')
      .eq('property_id', property.id)
      .order('title')
    assert.equal(table.error, null)
    assert.deepEqual(table.data?.map((row) => row.title), ['Active', 'Override'])

    const view = await anon.from('public_listings').select('id, title').eq('property_id', property.id).order('title')
    assert.equal(view.error, null)
    assert.deepEqual(view.data?.map((row) => row.title), ['Active', 'Override'])

    for (const hidden of ['paused', 'closed', 'expired']) {
      const byId = await anon.from('listings').select('id').eq('id', listings[hidden].id)
      assert.equal(byId.data?.length, 0, `${hidden} listing must be hidden in the table`)
      const inView = await anon.from('public_listings').select('id').eq('id', listings[hidden].id)
      assert.equal(inView.data?.length, 0, `${hidden} listing must be hidden in the view`)
    }
  })

  test('3. anonymous cannot read posted_by or source_ref from the listings table', async () => {
    const posted = await anon.from('listings').select('posted_by').eq('id', listings.active.id)
    assert.ok(posted.error, 'posted_by must not be readable')
    const ref = await anon.from('listings').select('source_ref').eq('id', listings.active.id)
    assert.ok(ref.error, 'source_ref must not be readable')
  })

  test('3. public_listings returns effective beds, baths, sqft, cover_path and photo_count', async () => {
    const { data, error } = await anon.from('public_listings').select('*').eq('property_id', property.id)
    assert.equal(error, null)
    const byTitle = Object.fromEntries((data ?? []).map((row) => [row.title, row]))

    const active = byTitle.Active
    assert.equal(Number(active.beds), 3)
    assert.equal(Number(active.baths), 2)
    assert.equal(Number(active.sqft), 1500)
    assert.equal(active.photo_count, 2)
    assert.match(active.cover_path, /-a\.png$/)
    assert.equal(active.address_line, property.address_line)
    assert.equal(active.is_sample, false)

    const override = byTitle.Override
    assert.equal(Number(override.beds), 4)
    assert.equal(Number(override.baths), 3.5)
    assert.equal(Number(override.sqft), 1800)
    assert.equal(override.photo_count, 0)
    assert.equal(override.cover_path, null)

    for (const secret of ['posted_by', 'source_ref', 'email', 'phone', 'name']) {
      assert.ok(!(secret in active), `public_listings must not expose ${secret}`)
    }
  })

  test('3. sitemap_properties reports has_listing and lastmod from public listings only', async () => {
    const quiet = await fx.property()
    const { data, error } = await anon.from('sitemap_properties').select('*').in('id', [property.id, quiet.id])
    assert.equal(error, null)
    const byId = Object.fromEntries((data ?? []).map((row) => [row.id, row]))
    assert.equal(byId[property.id].has_listing, true)
    assert.equal(byId[quiet.id].has_listing, false)
    assert.ok(Date.parse(byId[property.id].lastmod) >= Date.parse(property.updated_at))
    assert.ok(Date.parse(byId[quiet.id].lastmod) >= Date.parse(quiet.updated_at))
  })
})
