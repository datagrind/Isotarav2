import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, anonClient, rand, serviceClient } from './helpers.ts'

const service = serviceClient()
const anon = anonClient()
const fx = new Fixtures(service)
let a: Awaited<ReturnType<Fixtures['user']>>
let b: Awaited<ReturnType<Fixtures['user']>>
const refs = { a: `rls-${rand(8)}`, b: `rls-${rand(8)}` }

const rental = (ownerId: string, sourceRef: string) => ({
  owner_user_id: ownerId,
  source_ref: sourceRef,
  address_line: `12 Quillfeather Way ${rand(4)}`,
  city: 'Citrus Heights',
  state: 'CA',
  zip: '95610',
  monthly_rent_cents: 210000,
  beds: 2,
  baths: 1,
})

before(async () => {
  a = await fx.user('a')
  b = await fx.user('b')
  const { error } = await service.from('managed_rentals').insert([rental(a.id, refs.a), rental(b.id, refs.b)])
  assert.equal(error, null)
})

after(() => fx.cleanup())

describe('rls 06: managed_rentals', () => {
  test('13. an owner sees only their own managed rentals', async () => {
    const mine = await a.client.from('managed_rentals').select('source_ref, owner_user_id')
    assert.equal(mine.error, null)
    assert.deepEqual(mine.data?.map((row) => row.source_ref), [refs.a])
    const theirs = await b.client.from('managed_rentals').select('source_ref')
    assert.deepEqual(theirs.data?.map((row) => row.source_ref), [refs.b])
    const anonymous = await anon.from('managed_rentals').select('*')
    assert.ok(anonymous.error || (anonymous.data ?? []).length === 0)
  })

  test('13. nobody but the service role can write managed rentals', async () => {
    for (const [name, client] of [['user', a.client], ['anonymous', anon]] as const) {
      const insert = await client.from('managed_rentals').insert(rental(a.id, `rls-${rand(8)}`))
      assert.ok(insert.error, `${name} insert must fail`)
      const update = await client.from('managed_rentals').update({ monthly_rent_cents: 1 }).eq('source_ref', refs.a).select()
      assert.ok(update.error || (update.data ?? []).length === 0, `${name} update must change nothing`)
      const del = await client.from('managed_rentals').delete().eq('source_ref', refs.a).select()
      assert.ok(del.error || (del.data ?? []).length === 0, `${name} delete must change nothing`)
    }
    const row = await service.from('managed_rentals').select('monthly_rent_cents').eq('source_ref', refs.a).single()
    assert.equal(row.data?.monthly_rent_cents, 210000)
    const update = await service.from('managed_rentals').update({ monthly_rent_cents: 220000 }).eq('source_ref', refs.a).select('updated_at, monthly_rent_cents').single()
    assert.equal(update.error, null)
    assert.equal(update.data?.monthly_rent_cents, 220000)
  })
})
