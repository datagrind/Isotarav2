import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { Fixtures, anonClient, serviceClient } from './helpers.ts'

const service = serviceClient()
const anon = anonClient()
const fx = new Fixtures(service)
let a: Awaited<ReturnType<Fixtures['user']>>
let b: Awaited<ReturnType<Fixtures['user']>>

before(async () => {
  a = await fx.user('a')
  b = await fx.user('b')
})

after(() => fx.cleanup())

describe('rls 04: owner claims', () => {
  test('9. a user can insert a pending claim for themself', async () => {
    const home = await fx.property()
    const { data, error } = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    assert.equal(error, null)
    assert.equal(data!.status, 'pending')
    assert.equal(data!.method, 'postcard')
    assert.equal(data!.verified_at, null)

    const explicit = await a.client
      .from('owner_claims')
      .insert({ property_id: (await fx.property()).id, user_id: a.id, status: 'pending', method: 'postcard' })
    assert.equal(explicit.error, null)

    const twice = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id })
    assert.ok(twice.error, 'one claim per user and home')
  })

  test('9. a user cannot insert a claim as verified, with another method, or for another user', async () => {
    const home = await fx.property()
    const verified = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id, status: 'verified' })
    assert.equal(verified.error?.code, '42501')
    const stamped = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id, verified_at: new Date().toISOString() })
    assert.equal(stamped.error?.code, '42501')
    const auto = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id, method: 'dev-auto' })
    assert.equal(auto.error?.code, '42501')
    const other = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: b.id })
    assert.equal(other.error?.code, '42501')
    const { data } = await service.from('owner_claims').select('id').eq('property_id', home.id)
    assert.equal(data?.length, 0)
  })

  test('9. a user cannot update or delete a claim, and cannot see another user\'s claim', async () => {
    const home = await fx.property()
    const claim = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    assert.equal(claim.error, null)
    const id = claim.data!.id

    const verify = await a.client.from('owner_claims').update({ status: 'verified' }).eq('id', id).select()
    assert.ok(verify.error || (verify.data ?? []).length === 0)
    const del = await a.client.from('owner_claims').delete().eq('id', id).select()
    assert.ok(del.error || (del.data ?? []).length === 0)
    const row = await service.from('owner_claims').select('status').eq('id', id).single()
    assert.equal(row.data?.status, 'pending')

    const own = await a.client.from('owner_claims').select('id').eq('id', id)
    assert.equal(own.data?.length, 1)
    const others = await b.client.from('owner_claims').select('id').eq('id', id)
    assert.equal(others.error, null)
    assert.equal(others.data?.length, 0)
  })

  test('9. a second verified claim on the same home is rejected, even for the service role', async () => {
    const home = await fx.property()
    const first = await service.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    const second = await service.from('owner_claims').insert({ property_id: home.id, user_id: b.id }).select('*').single()
    assert.equal(first.error, null)
    assert.equal(second.error, null)

    // The verifier updates only the status; verified_at is stamped by the database.
    const verify = await service.from('owner_claims').update({ status: 'verified' }).eq('id', first.data!.id).select('*').single()
    assert.equal(verify.error, null)
    assert.equal(verify.data!.status, 'verified')
    assert.ok(verify.data!.verified_at)

    const clash = await service.from('owner_claims').update({ status: 'verified' }).eq('id', second.data!.id)
    assert.equal(clash.error?.code, '23505')
    const direct = await service
      .from('owner_claims')
      .insert({ property_id: home.id, user_id: (await fx.user('c')).id, status: 'verified', method: 'manual' })
    assert.equal(direct.error?.code, '23505')

    // After the first claim is revoked, the second can be verified.
    const revoke = await service.from('owner_claims').update({ status: 'revoked' }).eq('id', first.data!.id)
    assert.equal(revoke.error, null)
    const later = await service.from('owner_claims').update({ status: 'verified' }).eq('id', second.data!.id)
    assert.equal(later.error, null)
  })
})

describe('rls 04: owner details', () => {
  test('10. details are hidden from anonymous while pending, visible once verified, hidden again once revoked', async () => {
    const home = await fx.property()
    const claim = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    assert.equal(claim.error, null)
    const claimId = claim.data!.id

    const details = await a.client
      .from('property_owner_details')
      .insert({ claim_id: claimId, description: 'New roof in 2021', features: ['Solar panels', 'Fenced yard'], beds: 3, baths: 2, sqft: 1620 })
      .select('*')
      .single()
    assert.equal(details.error, null)
    assert.equal(details.data!.visible, false)
    assert.equal(details.data!.property_id, home.id)

    const photo = await service.from('listing_photos').insert({ claim_id: claimId, storage_path: `${a.id}/claim-${home.id}.png`, uploaded_by: a.id })
    assert.equal(photo.error, null)

    const visibleToAnon = async () => (await anon.from('property_owner_details').select('claim_id, visible').eq('claim_id', claimId)).data ?? []
    const photosToAnon = async () => (await anon.from('listing_photos').select('id').eq('claim_id', claimId)).data ?? []

    assert.equal((await visibleToAnon()).length, 0, 'pending: hidden')
    assert.equal((await photosToAnon()).length, 0, 'pending: photos hidden')
    assert.equal((await b.client.from('property_owner_details').select('claim_id').eq('claim_id', claimId)).data?.length, 0)
    assert.equal((await a.client.from('property_owner_details').select('claim_id').eq('claim_id', claimId)).data?.length, 1, 'the owner sees their own')

    const verify = await service.from('owner_claims').update({ status: 'verified' }).eq('id', claimId)
    assert.equal(verify.error, null)
    assert.equal((await visibleToAnon()).length, 1, 'verified: visible')
    assert.equal((await photosToAnon()).length, 1, 'verified: photos visible')
    assert.equal((await b.client.from('property_owner_details').select('claim_id').eq('claim_id', claimId)).data?.length, 1)

    const revoke = await service.from('owner_claims').update({ status: 'revoked' }).eq('id', claimId)
    assert.equal(revoke.error, null)
    assert.equal((await visibleToAnon()).length, 0, 'revoked: hidden again')
    assert.equal((await photosToAnon()).length, 0, 'revoked: photos hidden again')
  })

  test('10. details inserted after the claim is verified are visible at once; the user cannot choose visible', async () => {
    const home = await fx.property()
    const claim = await service.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    await service.from('owner_claims').update({ status: 'verified' }).eq('id', claim.data!.id)

    const forced = await a.client.from('property_owner_details').insert({ claim_id: claim.data!.id, visible: false })
    assert.equal(forced.error?.code, '42501', 'visible is not a column users can write')

    const ok = await a.client.from('property_owner_details').insert({ claim_id: claim.data!.id, description: 'Hello' }).select('visible').single()
    assert.equal(ok.error, null)
    assert.equal(ok.data!.visible, true)
  })

  test('10. a user cannot attach details to another user claim', async () => {
    const home = await fx.property()
    const claim = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    const forged = await b.client.from('property_owner_details').insert({ claim_id: claim.data!.id, description: 'Not mine' })
    assert.ok(forged.error)
  })

  test('10. a user can update only description, beds, baths, sqft and features', async () => {
    const home = await fx.property()
    const claim = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    await a.client.from('property_owner_details').insert({ claim_id: claim.data!.id, description: 'First' })
    const id = claim.data!.id

    const allowed = await a.client
      .from('property_owner_details')
      .update({ description: 'Second', beds: 4, baths: 2.5, sqft: 2000, features: ['Pool'] })
      .eq('claim_id', id)
      .select('*')
      .single()
    assert.equal(allowed.error, null)
    assert.equal(allowed.data!.description, 'Second')
    assert.deepEqual(allowed.data!.features, ['Pool'])

    const other = await fx.property()
    for (const change of [
      { visible: true },
      { property_id: other.id },
      { claim_id: crypto.randomUUID() },
      { updated_at: '2001-01-01T00:00:00Z' },
    ]) {
      const { error } = await a.client.from('property_owner_details').update(change).eq('claim_id', id)
      assert.equal(error?.code, '42501', `must reject ${Object.keys(change)[0]}`)
    }
    const row = await service.from('property_owner_details').select('visible, property_id').eq('claim_id', id).single()
    assert.equal(row.data?.visible, false)
    assert.equal(row.data?.property_id, home.id)

    // Someone else cannot update it.
    const stranger = await b.client.from('property_owner_details').update({ description: 'Hijacked' }).eq('claim_id', id).select()
    assert.ok(stranger.error || (stranger.data ?? []).length === 0)

    // Users cannot delete details.
    const del = await a.client.from('property_owner_details').delete().eq('claim_id', id).select()
    assert.ok(del.error || (del.data ?? []).length === 0)
  })

  test('10. feature and text limits are enforced by the database', async () => {
    const home = await fx.property()
    const claim = await a.client.from('owner_claims').insert({ property_id: home.id, user_id: a.id }).select('*').single()
    await a.client.from('property_owner_details').insert({ claim_id: claim.data!.id })
    const id = claim.data!.id
    const tooMany = await a.client.from('property_owner_details').update({ features: Array.from({ length: 21 }, (_, i) => `f${i}`) }).eq('claim_id', id)
    assert.ok(tooMany.error, '21 features rejected')
    const twenty = await a.client.from('property_owner_details').update({ features: Array.from({ length: 20 }, (_, i) => `f${i}`) }).eq('claim_id', id)
    assert.equal(twenty.error, null, '20 features accepted')
    const tooLong = await a.client.from('property_owner_details').update({ features: ['x'.repeat(61)] }).eq('claim_id', id)
    assert.ok(tooLong.error, 'a 61-character feature rejected')
    const exact = await a.client.from('property_owner_details').update({ features: ['x'.repeat(60)] }).eq('claim_id', id)
    assert.equal(exact.error, null, 'a 60-character feature accepted')
    const long = await a.client.from('property_owner_details').update({ description: 'x'.repeat(5001) }).eq('claim_id', id)
    assert.ok(long.error, 'description over 5000 rejected')
  })
})
