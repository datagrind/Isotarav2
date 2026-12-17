import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, anonClient, rand, serviceClient } from './helpers.ts'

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

describe('rls 02: slugify', () => {
  test('15. slugify returns the documented slugs', async () => {
    const cases: [string, string][] = [
      ['7421 Quillfeather Way', '7421-quillfeather-way'],
      ["  12 O'Brien Ct. #4 ", '12-o-brien-ct-4'],
      ['88 N.W. 3rd St', '88-n-w-3rd-st'],
      ['Ünïcode Rd', 'n-code-rd'],
      ['---', ''],
    ]
    for (const [input, expected] of cases) {
      const { data, error } = await service.rpc('slugify', { p_text: input })
      assert.equal(error, null)
      assert.equal(data, expected, `slugify(${JSON.stringify(input)})`)
    }
  })
})
