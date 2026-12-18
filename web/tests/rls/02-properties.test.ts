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

// The server creates homes with the service role on behalf of the signed-in user (created_by).
async function serverHome(overrides: Record<string, unknown> = {}) {
  const row = {
    zip: '92101',
    state: 'CA',
    city: 'San Diego',
    address_line: `${5000 + Math.floor(Math.random() * 4000)} Quillfeather Way ${rand(4)}`,
    source: 'user',
    created_by: alice.id,
    ...overrides,
  }
  return service.from('properties').insert(row).select('*').single()
}

describe('rls 02: homes are created by the server', () => {
  test('4. a signed-in user cannot insert into properties, and neither can an anonymous visitor', async () => {
    for (const source of ['user', 'overture', 'import']) {
      const row = { zip: '95610', state: 'CA', city: 'Citrus Heights', address_line: `1 Quillfeather Way ${rand(6)}`, source, created_by: alice.id }
      const signedIn = await alice.client.from('properties').insert(row)
      assert.equal(signedIn.error?.code, '42501', `signed-in insert, source ${source}`)
      const anonymous = await anonClient().from('properties').insert(row)
      assert.ok(anonymous.error, `anonymous insert, source ${source}`)
      assert.equal(anonymous.error?.code, '42501')
    }
  })

  test('4. the service role inserts a home for a ZIP in no market; the trigger normalises it', async () => {
    for (const source of ['user', 'overture']) {
      const line = `  ${5000 + Math.floor(Math.random() * 4000)} Quillfeather Way ${rand(4)}  `
      const { data, error } = await serverHome({
        address_line: line,
        unit: ' Apt 4 ',
        source,
        city: '  San Diego ',
        county: '  ',
        lat: 32.7157,
        lng: -117.1611,
        county_fips: '06073',
        tract_geoid: '06073005000',
        // Chosen by the caller and overwritten by the trigger.
        city_slug: 'elsewhere',
        address_slug: 'attacker-chosen',
        is_sample: true,
        source_ref: 'forged',
      })
      assert.equal(error, null, source)
      fx.propertyIds.push(data!.id)
      assert.equal(data!.zip, '92101')
      assert.equal(data!.state, 'CA')
      assert.equal(data!.city, 'San Diego')
      assert.equal(data!.city_slug, 'san-diego')
      assert.equal(data!.county, null)
      assert.equal(data!.is_sample, false)
      assert.equal(data!.created_by, alice.id)
      assert.equal(data!.source_ref, null)
      assert.equal(data!.address_line, line.trim())
      assert.equal(data!.unit, 'Apt 4')
      assert.equal(data!.address_slug, `${line.trim()} Apt 4`.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
      assert.equal(data!.source, source)
      assert.equal(data!.lat, 32.7157)
      assert.equal(data!.lng, -117.1611)
      assert.equal(data!.county_fips, '06073')
      assert.equal(data!.tract_geoid, '06073005000')
      assert.equal(typeof data!.address_key, 'string')
      assert.ok(data!.address_key.length > 0)
    }
  })

  test('4. a home without created_by, or with an empty city or an unsluggable city, is refused', async () => {
    const noCreator = await serverHome({ created_by: null })
    assert.equal(noCreator.error?.code, '23514')
    assert.match(noCreator.error?.message ?? '', /needs the account that added it/)
    for (const city of ['', '   ', '###']) {
      const refused = await serverHome({ city })
      assert.equal(refused.error?.code, '23514', `city ${JSON.stringify(city)}`)
      assert.match(refused.error?.message ?? '', /needs a city/)
    }
  })

  test('4. the table checks refuse a bad ZIP, state, FIPS code or tract', async () => {
    for (const override of [{ zip: '9210' }, { zip: 'ABCDE' }, { state: 'Calif' }, { county_fips: '6073' }, { tract_geoid: '0607300500' }]) {
      const refused = await serverHome(override)
      assert.equal(refused.error?.code, '23514', JSON.stringify(override))
    }
  })

  test('4. an address that slugs to nothing, or to a reserved word, is rejected', async () => {
    assert.ok((await serverHome({ address_line: '###' })).error)
    assert.ok((await serverHome({ address_line: 'Rentals' })).error)
  })

  test('4. users cannot update or delete homes', async () => {
    const home = await fx.property()
    const update = await alice.client.from('properties').update({ address_line: 'Hacked' }).eq('id', home.id).select()
    assert.ok(update.error || (update.data ?? []).length === 0)
    const del = await alice.client.from('properties').delete().eq('id', home.id).select()
    assert.ok(del.error || (del.data ?? []).length === 0)
    const { data } = await service.from('properties').select('address_line').eq('id', home.id).single()
    assert.equal(data?.address_line, home.address_line)

    // Also a home the user was the creator of.
    const created = await serverHome()
    assert.equal(created.error, null)
    fx.propertyIds.push(created.data!.id)
    const own = await alice.client.from('properties').update({ address_line: 'Hacked' }).eq('id', created.data!.id).select()
    assert.ok(own.error || (own.data ?? []).length === 0)
    const ownDel = await alice.client.from('properties').delete().eq('id', created.data!.id).select()
    assert.ok(ownDel.error || (ownDel.data ?? []).length === 0)
  })

  test('4. the same address cannot be created twice', async () => {
    const line = `77 Quillfeather Way ${rand(6)}`
    const first = await serverHome({ address_line: line })
    assert.equal(first.error, null)
    fx.propertyIds.push(first.data!.id)
    const second = await serverHome({ address_line: line.toUpperCase(), created_by: bob.id })
    assert.equal(second.error?.code, '23505', 'duplicate slug must be rejected')
  })

  test('4. rows from another source pass through untouched', async () => {
    const home = await fx.property({ source: 'import', created_by: null, is_sample: true, city: ' Spaced ', city_slug: 'spaced-city' })
    assert.equal(home.is_sample, true)
    assert.equal(home.city, ' Spaced ')
    assert.equal(home.city_slug, 'spaced-city')
    assert.equal(home.created_by, null)
  })
})

describe('rls 02: homes added for users stay out of public lists until they are indexable', () => {
  test('4. such a home is in the sitemap view only while it has a public listing, and never in the city directory', async () => {
    // Its own market: the other test files run in parallel and add homes to 95610.
    const market = await fx.market()
    const carol = await fx.user('carol')
    const anon = anonClient()
    const created = await serverHome({ zip: market.zip, state: market.state, city: market.city, created_by: carol.id })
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
    const record = await fx.property({ zip: market.zip, state: market.state, city: created.data!.city, city_slug: city.citySlug })
    const directory = await listProperties(city, { pageSize: 100 }, anon)
    assert.deepEqual(directory.rows.map((row) => row.id), [record.id])
    assert.equal(directory.total, 1)
    assert.equal(await countProperties(city, anon), 1)
  })

  test('5. one account can add at most 20 new addresses a day, also through the service role', async () => {
    const dave = await fx.user('dave')
    const erin = await fx.user('erin')
    const tag = rand(6)
    const home = (i: number, by: string, extra: Record<string, unknown> = {}) =>
      ({ zip: '92101', state: 'CA', city: 'San Diego', address_line: `${i} Capfeather Way ${tag}`, source: 'user', created_by: by, ...extra })
    const rows = Array.from({ length: 20 }, (_, i) => home(4000 + i, dave.id, { source: i % 2 ? 'overture' : 'user' }))
    const first = await service.from('properties').insert(rows).select('id')
    assert.equal(first.error, null)
    assert.equal(first.data?.length, 20)
    fx.propertyIds.push(...first.data!.map((row) => row.id as string))

    const over = await service.from('properties').insert(home(4999, dave.id)).select('id')
    assert.equal(over.error?.code, '23514')
    assert.match(over.error?.message ?? '', /at most 20 new addresses a day/)

    // The cap is per account: another user is not affected.
    const other = await service.from('properties').insert(home(4998, erin.id)).select('id').single()
    assert.equal(other.error, null)
    fx.propertyIds.push(other.data!.id)

    // A batch that would cross the cap is rejected whole.
    const batch = Array.from({ length: 20 }, (_, i) => home(6000 + i, erin.id))
    const crossing = await service.from('properties').insert(batch).select('id')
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
