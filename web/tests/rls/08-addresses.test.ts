import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { Fixtures, anonClient, daysFromNow, rand, serviceClient, shortId } from './helpers.ts'

const service = serviceClient()
const anon = anonClient()
const fx = new Fixtures(service)
let alice: Awaited<ReturnType<Fixtures['user']>>

const wordPairs = JSON.parse(readFileSync(new URL('../../lib/listings/addresses/word-pairs.json', import.meta.url), 'utf8')) as Record<string, string>
const keyCases = JSON.parse(readFileSync(new URL('../fixtures/address-keys.json', import.meta.url), 'utf8')) as { text: string; slug: string; key: string }[]

before(async () => {
  alice = await fx.user('alice')
})

after(() => fx.cleanup())

// The daily cap is 20 homes per account, so the fixtures spread their homes over several accounts.
const creators: { id: string; used: number }[] = []
async function creator(): Promise<string> {
  let current = creators.at(-1)
  if (!current || current.used >= 10) {
    current = { id: (await fx.user('creator')).id, used: 0 }
    creators.push(current)
  }
  current.used += 1
  return current.id
}

/** A home created the way the server creates it: service role, on behalf of a user. */
async function serverHome(overrides: Record<string, unknown> = {}) {
  const { data, error } = await service
    .from('properties')
    .insert({
      zip: '92101',
      state: 'CA',
      city: 'San Diego',
      address_line: `${1000 + Math.floor(Math.random() * 90000)} Quillfeather Way ${rand(4)}`,
      source: 'user',
      created_by: await creator(),
      ...overrides,
    })
    .select('*')
    .single()
  if (data) fx.propertyIds.push(data.id)
  return { data, error }
}

async function ok(overrides: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { data, error } = await serverHome(overrides)
  assert.equal(error, null)
  return data!
}

describe('rls 08: slug and address key', () => {
  test('3. slugify and address_key agree with every case of address-keys.json', async () => {
    assert.equal(keyCases.length, 81)
    for (const c of keyCases) {
      const slug = await service.rpc('slugify', { p_text: c.text })
      assert.equal(slug.error, null)
      assert.equal(slug.data, c.slug, `slugify(${JSON.stringify(c.text)})`)
      const key = await service.rpc('address_key', { p_slug: c.slug })
      assert.equal(key.error, null)
      assert.equal(key.data, c.key, `address_key(${JSON.stringify(c.slug)})`)
    }
  })

  test('3. address_key shortens each of the 89 words of word-pairs.json', async () => {
    const entries = Object.entries(wordPairs)
    assert.equal(entries.length, 89)
    for (const [source, short] of entries) {
      const { data, error } = await service.rpc('address_key', { p_slug: source })
      assert.equal(error, null)
      assert.equal(data, short, `address_key(${source})`)
    }
  })

  test('3. address_key of the empty string is the empty string, and anonymous may call it', async () => {
    const empty = await anon.rpc('address_key', { p_slug: '' })
    assert.equal(empty.error, null)
    assert.equal(empty.data, '')
    const some = await anon.rpc('address_key', { p_slug: '1-main-street' })
    assert.equal(some.data, '1-main-st')
  })
})

describe('rls 08: one home per address key', () => {
  test('4. a spelling variant of an existing address is refused; another city and a unit are different homes', async () => {
    const number = 10000 + Math.floor(Math.random() * 80000)
    const street = `Sunrise ${rand(5)}`
    const first = await ok({ address_line: `${number} ${street} Boulevard` })
    assert.equal(first.address_key, `${number}-${street.toLowerCase().replace(' ', '-')}-blvd`)

    const variant = await serverHome({ address_line: `${number} ${street} Blvd` })
    assert.equal(variant.error?.code, '23505')
    const shouting = await serverHome({ address_line: `${number} ${street.toUpperCase()} BLVD.` })
    assert.equal(shouting.error?.code, '23505')

    const elsewhere = await serverHome({ address_line: `${number} ${street} Blvd`, zip: '92501', city: 'Riverside' })
    assert.equal(elsewhere.error, null)
    const otherState = await serverHome({ address_line: `${number} ${street} Blvd`, zip: '97201', state: 'OR', city: 'San Diego' })
    assert.equal(otherState.error, null)

    const withUnit = await serverHome({ address_line: `${number} ${street} Blvd`, unit: 'Apt 2' })
    assert.equal(withUnit.error, null)
    assert.notEqual(withUnit.data!.address_key, first.address_key)
    const sameUnit = await serverHome({ address_line: `${number} ${street} Boulevard`, unit: 'Apartment 2' })
    assert.equal(sameUnit.error?.code, '23505', 'a unit spelled out is the same unit')
  })
})

describe('rls 08: property_indexable', () => {
  const indexable = async (id: string) => {
    const { data, error } = await anon.rpc('property_indexable', { p_property_id: id })
    assert.equal(error, null)
    return data
  }
  const claim = async (propertyId: string, status: string) => {
    const user = await fx.user(`claim-${status}`)
    const { error } = await service
      .from('owner_claims')
      .insert({ property_id: propertyId, user_id: user.id, status, method: 'manual', verified_at: status === 'verified' ? new Date().toISOString() : null })
    assert.equal(error, null, `claim ${status}`)
  }

  for (const source of ['user', 'overture']) {
    test(`7. a ${source} home with no listing and no claim is not indexable`, async () => {
      assert.equal(await indexable((await ok({ source })).id), false)
    })

    test(`7. a ${source} home with a public listing is indexable; expired and non-active listings do not count`, async () => {
      const live = await ok({ source })
      await fx.listing(live.id, alice.id)
      assert.equal(await indexable(live.id), true)

      const expired = await ok({ source })
      await fx.listing(expired.id, alice.id, { expires_at: daysFromNow(-1) })
      assert.equal(await indexable(expired.id), false)

      for (const status of ['paused', 'closed']) {
        const home = await ok({ source })
        await fx.listing(home.id, alice.id, { status })
        assert.equal(await indexable(home.id), false, status)
      }
    })

    test(`7. a ${source} home is indexable with a verified claim only`, async () => {
      for (const [status, expected] of [['pending', false], ['verified', true], ['rejected', false], ['revoked', false]] as const) {
        const home = await ok({ source })
        await claim(home.id, status)
        assert.equal(await indexable(home.id), expected, status)
      }
    })
  }

  test('7. a home from a public-records import is indexable, and an unknown id is not', async () => {
    const sample = await fx.property({ source: 'sample' })
    assert.equal(await indexable(sample.id), true)
    const imported = await fx.property({ source: 'import' })
    assert.equal(await indexable(imported.id), true)
    assert.equal(await indexable('00000000-0000-4000-8000-000000000000'), false)
  })
})

describe('rls 08: sitemap_properties and public_cities', () => {
  test('8. the sitemap holds exactly the indexable homes, and public_cities counts them; anonymous reads both', async () => {
    const tag = rand(8)
    const slug = `rls-${tag}`
    const here = { zip: '92101', state: 'ZZ', city: `Rls ${tag}` }
    // Not indexable: a bare user home, a bare overture home, a home with a pending claim.
    const bareUser = await ok(here)
    const bareOverture = await ok({ ...here, source: 'overture' })
    const pending = await ok(here)
    await service.from('owner_claims').insert({ property_id: pending.id, user_id: (await fx.user('p')).id, status: 'pending', method: 'manual' })
    // Indexable: a home with a public listing (two of them), a verified claim, an import, a sample import.
    const listed = await ok(here)
    await fx.listing(listed.id, alice.id)
    await fx.listing(listed.id, alice.id, { kind: 'sale', price_cents: 400000000 })
    await fx.listing(listed.id, alice.id, { status: 'paused' })
    const verified = await ok(here)
    await service.from('owner_claims').insert({ property_id: verified.id, user_id: (await fx.user('v')).id, status: 'verified', method: 'manual', verified_at: new Date().toISOString() })
    const imported = await fx.property({ ...here, source: 'import', city_slug: slug, created_by: null })
    const sampleHome = await fx.property({ ...here, source: 'sample', city_slug: slug, is_sample: true })
    const all = [bareUser, bareOverture, pending, listed, verified, imported, sampleHome]
    assert.ok(all.every((home) => home.city_slug === slug))

    const sitemap = await anon.from('sitemap_properties').select('id, has_listing').in('id', all.map((home) => home.id))
    assert.equal(sitemap.error, null)
    assert.deepEqual(
      (sitemap.data ?? []).map((row) => row.id).sort(),
      [listed.id, verified.id, imported.id, sampleHome.id].sort(),
    )
    assert.equal(sitemap.data!.find((row) => row.id === listed.id)!.has_listing, true)
    assert.equal(sitemap.data!.find((row) => row.id === verified.id)!.has_listing, false)
    const columns = await anon.from('sitemap_properties').select('id, state, city_slug, address_slug, is_sample, has_listing, lastmod').limit(1)
    assert.equal(columns.error, null)

    const cities = await anon.from('public_cities').select('*').eq('state', 'ZZ').eq('city_slug', slug)
    assert.equal(cities.error, null)
    assert.equal(cities.data?.length, 1)
    const row = cities.data![0]
    assert.equal(row.home_count, 7)
    assert.equal(row.indexable_count, 3, 'listed, verified and imported')
    assert.equal(row.sample_indexable_count, 1)
    assert.equal(row.listing_count, 2)
    assert.equal(row.city, `Rls ${tag}`)
    assert.ok(Date.parse(row.lastmod) > 0)
    for (const key of ['state', 'city_slug', 'city', 'home_count', 'indexable_count', 'sample_indexable_count', 'listing_count', 'lastmod']) assert.ok(key in row, key)
  })

  test('8. public_cities picks the most common spelling, and the smaller one on a tie', async () => {
    const slug = `rls-${rand(8)}`
    const base = { state: 'ZZ', city_slug: slug, source: 'import', created_by: null }
    await fx.property({ ...base, city: 'Zed Town' })
    await fx.property({ ...base, city: 'Zed Town' })
    await fx.property({ ...base, city: 'Alt Town' })
    const first = await anon.from('public_cities').select('city, home_count').eq('state', 'ZZ').eq('city_slug', slug).single()
    assert.equal(first.data?.city, 'Zed Town')
    assert.equal(first.data?.home_count, 3)
    await fx.property({ ...base, city: 'Alt Town' })
    const tie = await anon.from('public_cities').select('city, home_count').eq('state', 'ZZ').eq('city_slug', slug).single()
    assert.equal(tie.data?.city, 'Alt Town')
    assert.equal(tie.data?.home_count, 4)
  })
})

describe('rls 08: Isotara listings compare addresses by key', () => {
  // A rental on "{n} {street} Lane" in ZIP 95610, Citrus Heights.
  async function rentalOn(userId: string, over: Record<string, unknown> = {}) {
    const number = 10000 + Math.floor(Math.random() * 80000)
    const street = `Keytest ${rand(5)}`
    const sourceRef = `rls-${rand(12)}`
    const { error } = await service.from('managed_rentals').insert({
      owner_user_id: userId,
      source_ref: sourceRef,
      address_line: `${number} ${street} Lane`,
      city: 'Citrus Heights',
      state: 'CA',
      zip: '95610',
      monthly_rent_cents: 200000,
      ...over,
    })
    assert.equal(error, null)
    return { sourceRef, number, street }
  }
  const post = (user: Awaited<ReturnType<Fixtures['user']>>, propertyId: string, sourceRef: string) =>
    user.client.from('listings').insert({
      short_id: shortId(),
      property_id: propertyId,
      kind: 'rent',
      price_cents: 200000,
      title: 'From Isotara',
      description: 'Rental',
      posted_by: user.id,
      source: 'isotara',
      source_ref: sourceRef,
    })

  test('9. a home whose slug is another spelling of the rental address is accepted', async () => {
    const user = await fx.user('isotara-key')
    const { sourceRef, number, street } = await rentalOn(user.id)
    const home = await serverHome({ zip: '95610', city: 'Citrus Heights', address_line: `${number} ${street} Ln`, created_by: user.id })
    assert.equal(home.error, null)
    const accepted = await post(user, home.data!.id, sourceRef)
    assert.equal(accepted.error, null, 'Lane against Ln')
  })

  test('9. a home with another address key is refused', async () => {
    const user = await fx.user('isotara-key-other')
    const { sourceRef, number, street } = await rentalOn(user.id)
    const home = await serverHome({ zip: '95610', city: 'Citrus Heights', address_line: `${number + 2} ${street} Ln`, created_by: user.id })
    assert.equal(home.error, null)
    const refused = await post(user, home.data!.id, sourceRef)
    assert.ok(refused.error, 'another house number')
  })

  test('9. a home with the same key but another ZIP and another city is refused; the same city alone is enough', async () => {
    const user = await fx.user('isotara-key-place')
    const { sourceRef, number, street } = await rentalOn(user.id)
    const farAway = await serverHome({ zip: '92101', city: 'San Diego', address_line: `${number} ${street} Ln`, created_by: user.id })
    assert.equal(farAway.error, null)
    const refused = await post(user, farAway.data!.id, sourceRef)
    assert.ok(refused.error, 'both the ZIP and the city differ')

    const otherZip = await serverHome({ zip: '95621', city: 'Citrus Heights', address_line: `${number} ${street} Ln`, created_by: user.id })
    assert.equal(otherZip.error, null)
    const accepted = await post(user, otherZip.data!.id, sourceRef)
    assert.equal(accepted.error, null, 'the same city, the file ZIP differs')
  })
})

describe('rls 08: discard_home', () => {
  const discard = (propertyId: string, userId: string) => service.rpc('discard_home', { p_property_id: propertyId, p_user_id: userId })
  const exists = async (id: string) => {
    const { data, error } = await service.from('properties').select('id').eq('id', id)
    assert.equal(error, null)
    return (data ?? []).length === 1
  }
  /** A fresh home created for a fresh user, the way the server creates it. */
  async function freshHome(overrides: Record<string, unknown> = {}) {
    const user = await fx.user('discard')
    const home = await ok({ created_by: user.id, ...overrides })
    return { user, home }
  }

  test('10. a fresh home of that user with nothing on it is deleted and the function says true', async () => {
    const { user, home } = await freshHome()
    const { data, error } = await discard(home.id, user.id)
    assert.equal(error, null)
    assert.equal(data, true)
    assert.equal(await exists(home.id), false)

    const overture = await freshHome({ source: 'overture' })
    assert.equal((await discard(overture.home.id, overture.user.id)).data, true, 'an overture home too')
    assert.equal(await exists(overture.home.id), false)
  })

  test('10. a home of another user is kept', async () => {
    const { home } = await freshHome()
    const other = await fx.user('discard-other')
    const { data, error } = await discard(home.id, other.id)
    assert.equal(error, null)
    assert.equal(data, false)
    assert.equal(await exists(home.id), true)
  })

  test('10. a home whose source is neither user nor overture is kept', async () => {
    const { user, home } = await freshHome({
      source: 'import',
      source_ref: `rls-${rand(10)}`,
      city_slug: 'san-diego',
      address_slug: `discard-${rand(10)}`,
    })
    assert.equal((await discard(home.id, user.id)).data, false)
    assert.equal(await exists(home.id), true)
  })

  test('10. a home with a listing, a claim or a sale is kept', async () => {
    const withListing = await freshHome()
    await fx.listing(withListing.home.id, withListing.user.id)
    assert.equal((await discard(withListing.home.id, withListing.user.id)).data, false, 'listing')
    assert.equal(await exists(withListing.home.id), true)

    const withClaim = await freshHome()
    const claim = await service.from('owner_claims').insert({ property_id: withClaim.home.id, user_id: withClaim.user.id }).select('id').single()
    assert.equal(claim.error, null)
    assert.equal((await discard(withClaim.home.id, withClaim.user.id)).data, false, 'claim')
    assert.equal(await exists(withClaim.home.id), true)

    const withDetails = await freshHome()
    const claimRow = await service.from('owner_claims').insert({ property_id: withDetails.home.id, user_id: withDetails.user.id }).select('id').single()
    assert.equal(claimRow.error, null)
    const details = await service.from('property_owner_details').insert({ claim_id: claimRow.data!.id, description: 'Details' })
    assert.equal(details.error, null)
    assert.equal((await discard(withDetails.home.id, withDetails.user.id)).data, false, 'owner details (and claim)')
    assert.equal(await exists(withDetails.home.id), true)

    const withSale = await freshHome()
    const sale = await service.from('property_sales').insert({ property_id: withSale.home.id, sale_date: '2020-01-01', source: 'rls' })
    assert.equal(sale.error, null)
    assert.equal((await discard(withSale.home.id, withSale.user.id)).data, false, 'sale')
    assert.equal(await exists(withSale.home.id), true)
  })

  test('10. a home older than 10 minutes is kept', async () => {
    const { user, home } = await freshHome()
    const aged = await service.from('properties').update({ created_at: new Date(Date.now() - 11 * 60_000).toISOString() }).eq('id', home.id)
    assert.equal(aged.error, null)
    assert.equal((await discard(home.id, user.id)).data, false)
    assert.equal(await exists(home.id), true)
  })

  test('10. an id that does not exist gives false', async () => {
    const { data, error } = await discard('00000000-0000-4000-8000-000000000000', alice.id)
    assert.equal(error, null)
    assert.equal(data, false)
  })

  test('10. neither anon nor a signed-in user can call it', async () => {
    const { user, home } = await freshHome()
    const asAnon = await anon.rpc('discard_home', { p_property_id: home.id, p_user_id: user.id })
    assert.ok(asAnon.error, 'anon is refused')
    assert.match(asAnon.error!.message, /permission denied/i)
    const asUser = await user.client.rpc('discard_home', { p_property_id: home.id, p_user_id: user.id })
    assert.ok(asUser.error, 'a signed-in user is refused')
    assert.match(asUser.error!.message, /permission denied/i)
    assert.equal(await exists(home.id), true)
  })
})
