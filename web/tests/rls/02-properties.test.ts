import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { countProperties, listProperties } from '../../lib/listings/queries.ts'
import { Fixtures, anonClient, rand, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const fx = new Fixtures(service)
let alice: Awaited<ReturnType<Fixtures['user']>>
let bob: Awaited<ReturnType<Fixtures['user']>>

before(async () => {
  alice = await fx.user('alice')
  bob = await fx.user('bob')
})

after(() => fx.cleanup())

describe('rls 02: homes created by users', () => {
  test('4. a user can create a home with source = user in an active market; the trigger normalises it', async () => {
    const line = `  ${5000 + Math.floor(Math.random() * 4000)} Quillfeather Way ${rand(4)}  `
    const { data, error } = await alice.client
      .from('properties')
      .insert({
        zip: '95610',
        address_line: line,
        unit: ' Apt 4 ',
        source: 'user',
        // Everything below is attacker-chosen and must be overwritten.
        state: 'NV',
        city: 'Elsewhere',
        city_slug: 'elsewhere',
        county: 'Nowhere',
        address_slug: 'attacker-chosen',
        is_sample: true,
        created_by: bob.id,
        source_ref: 'forged',
      })
      .select('*')
      .single()
    assert.equal(error, null)
    fx.propertyIds.push(data!.id)
    assert.equal(data!.state, 'CA')
    assert.equal(data!.city, 'Citrus Heights')
    assert.equal(data!.city_slug, 'citrus-heights')
    assert.equal(data!.county, 'Sacramento')
    assert.equal(data!.is_sample, false)
    assert.equal(data!.created_by, alice.id)
    assert.equal(data!.source_ref, null)
    assert.equal(data!.address_line, line.trim())
    assert.equal(data!.unit, 'Apt 4')
    assert.equal(data!.address_slug, `${line.trim()} Apt 4`.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
    assert.equal(data!.source, 'user')
  })

  test('4. a user cannot create a home with another source', async () => {
    for (const source of ['import', 'fixture', 'sample']) {
      const { error } = await alice.client
        .from('properties')
        .insert({ zip: '95610', address_line: `1 Quillfeather Way ${rand(6)}`, state: 'CA', city: 'x', city_slug: 'x', address_slug: `x-${rand(6)}`, source })
      assert.ok(error, `source ${source} must be rejected`)
    }
  })

  test('4. an inactive or unknown ZIP is rejected', async () => {
    const inactive = await fx.market(false)
    const closed = await alice.client
      .from('properties')
      .insert({ zip: inactive.zip, address_line: `2 Quillfeather Way ${rand(6)}`, source: 'user' })
    assert.ok(closed.error, 'inactive market must be rejected')

    const unknown = await alice.client
      .from('properties')
      .insert({ zip: '00000', address_line: `3 Quillfeather Way ${rand(6)}`, source: 'user' })
    assert.ok(unknown.error, 'unknown ZIP must be rejected')
  })

  test('4. an address that slugs to nothing, or to a reserved word, is rejected', async () => {
    const empty = await alice.client.from('properties').insert({ zip: '95610', address_line: '###', source: 'user' })
    assert.ok(empty.error)
    const reserved = await alice.client.from('properties').insert({ zip: '95610', address_line: 'Rentals', source: 'user' })
    assert.ok(reserved.error)
  })

  test('4. users cannot update or delete homes', async () => {
    const home = await fx.property()
    const update = await alice.client.from('properties').update({ address_line: 'Hacked' }).eq('id', home.id).select()
    assert.ok(update.error || (update.data ?? []).length === 0)
    const del = await alice.client.from('properties').delete().eq('id', home.id).select()
    assert.ok(del.error || (del.data ?? []).length === 0)
    const { data } = await service.from('properties').select('address_line').eq('id', home.id).single()
    assert.equal(data?.address_line, home.address_line)

    // Also a home the user created themself.
    const created = await alice.client
      .from('properties')
      .insert({ zip: '95610', address_line: `9 Quillfeather Way ${rand(6)}`, source: 'user' })
      .select('id, address_line')
      .single()
    assert.equal(created.error, null)
    fx.propertyIds.push(created.data!.id)
    const own = await alice.client.from('properties').update({ address_line: 'Hacked' }).eq('id', created.data!.id).select()
    assert.ok(own.error || (own.data ?? []).length === 0)
    const ownDel = await alice.client.from('properties').delete().eq('id', created.data!.id).select()
    assert.ok(ownDel.error || (ownDel.data ?? []).length === 0)
  })

  test('4. the same address cannot be created twice', async () => {
    const line = `77 Quillfeather Way ${rand(6)}`
    const first = await alice.client.from('properties').insert({ zip: '95610', address_line: line, source: 'user' }).select('id').single()
    assert.equal(first.error, null)
    fx.propertyIds.push(first.data!.id)
    const second = await bob.client.from('properties').insert({ zip: '95610', address_line: line.toUpperCase(), source: 'user' })
    assert.ok(second.error, 'duplicate slug must be rejected')
  })
})

describe('rls 02: homes added by users stay out of public lists until they carry a listing', () => {
  test('4. such a home is in the sitemap view only while it has a public listing, and never in the city directory', async () => {
    // Its own market: the other test files run in parallel and add homes to 95610.
    const market = await fx.market()
    const carol = await fx.user('carol')
    const anon = anonClient()
    const created = await carol.client
      .from('properties')
      .insert({ zip: market.zip, address_line: `31 Quillfeather Way ${rand(6)}`, source: 'user' })
      .select('id, state, city_slug')
      .single()
    assert.equal(created.error, null)
    const id = created.data!.id as string
    fx.propertyIds.push(id)

    const inSitemap = async (): Promise<{ has_listing: boolean }[]> => {
      const { data, error } = await anon.from('sitemap_properties').select('has_listing').eq('id', id)
      assert.equal(error, null)
      return (data ?? []) as { has_listing: boolean }[]
    }
    assert.deepEqual(await inSitemap(), [], 'a bare typed address is not in any sitemap')

    const listing = await carol.client
      .from('listings')
      .insert({
        short_id: shortId(), property_id: id, kind: 'rent', price_cents: 150000,
        title: 'One bedroom', description: 'Near the park.', posted_by: carol.id,
      })
      .select('id')
      .single()
    assert.equal(listing.error, null)
    assert.deepEqual(await inSitemap(), [{ has_listing: true }])

    const paused = await carol.client.from('listings').update({ status: 'paused' }).eq('id', listing.data!.id).select('id')
    assert.equal(paused.error, null)
    assert.deepEqual(await inSitemap(), [], 'and it leaves the sitemap when the listing is no longer public')

    // The city directory lists public-record homes only: here the one home from the fixture below.
    const city = { state: created.data!.state as string, citySlug: created.data!.city_slug as string }
    assert.equal(await countProperties(city, anon), 0)
    assert.deepEqual((await listProperties(city, { pageSize: 100 }, anon)).rows, [])
    const record = await fx.property({ zip: market.zip, state: market.state, city: market.city, city_slug: market.city_slug })
    const directory = await listProperties(city, { pageSize: 100 }, anon)
    assert.deepEqual(directory.rows.map((row) => row.id), [record.id])
    assert.equal(directory.total, 1)
    assert.equal(await countProperties(city, anon), 1)
  })

  test('4. one account can add at most 20 new addresses a day', async () => {
    const dave = await fx.user('dave')
    const erin = await fx.user('erin')
    const tag = rand(6)
    const rows = Array.from({ length: 20 }, (_, i) => ({ zip: '95610', address_line: `${4000 + i} Capfeather Way ${tag}`, source: 'user' }))
    const first = await dave.client.from('properties').insert(rows).select('id')
    assert.equal(first.error, null)
    assert.equal(first.data?.length, 20)
    fx.propertyIds.push(...first.data!.map((row) => row.id as string))

    const over = await dave.client.from('properties').insert({ zip: '95610', address_line: `4999 Capfeather Way ${tag}`, source: 'user' }).select('id')
    assert.equal(over.error?.code, '23514')
    assert.match(over.error?.message ?? '', /at most 20 new addresses a day/)

    // The cap is per account: another user is not affected.
    const other = await erin.client.from('properties').insert({ zip: '95610', address_line: `4998 Capfeather Way ${tag}`, source: 'user' }).select('id').single()
    assert.equal(other.error, null)
    fx.propertyIds.push(other.data!.id)

    // A batch that would cross the cap is rejected whole.
    const batch = Array.from({ length: 20 }, (_, i) => ({ zip: '95610', address_line: `${6000 + i} Capfeather Way ${tag}`, source: 'user' }))
    const crossing = await erin.client.from('properties').insert(batch).select('id')
    assert.equal(crossing.error?.code, '23514')
    const { count } = await service.from('properties').select('id', { count: 'exact', head: true }).eq('created_by', erin.id)
    assert.equal(count, 1)
  })
})

describe('rls 02: slugify', () => {
  test('15. slugify returns the documented slugs', async () => {
    const cases: [string, string][] = [
      ['7421 Quillfeather Way', '7421-quillfeather-way'],
      ["  12 O'Brien Ct. #4 ", '12-o-brien-ct-4'],
      ['88 N.W. 3rd St', '88-n-w-3rd-st'],
      ['Ünïcode Rd', 'unicode-rd'],
      ['12 La Cañada Way', '12-la-canada-way'],
      ['45 Café Straße', '45-cafe-stra-e'],
      ['日本語 123', '123'],
      ['---', ''],
    ]
    for (const [input, expected] of cases) {
      const { data, error } = await service.rpc('slugify', { p_text: input })
      assert.equal(error, null)
      assert.equal(data, expected, `slugify(${JSON.stringify(input)})`)
    }
  })
})
