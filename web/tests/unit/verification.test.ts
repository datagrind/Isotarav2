import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ListingsClient } from '../../lib/supabase/service-core.ts'
import { createSupabaseManagedRentalSource } from '../../lib/listings/sources/managed-rentals.ts'
import {
  createDevAutoVerifier,
  getOwnershipVerifier,
  postcardStubVerifier,
} from '../../lib/listings/verification/ownership.ts'
import { getTrustProvider, noTrustProvider } from '../../lib/listings/verification/trust.ts'
import type { OwnerClaim, Property } from '../../lib/listings/types.ts'

const claim = {
  id: 'claim-1',
  property_id: 'prop-1',
  user_id: 'user-1',
  status: 'pending',
  method: 'postcard',
  verified_at: null,
  created_at: '2026-12-01T00:00:00Z',
} satisfies OwnerClaim
const property = { id: 'prop-1' } as Property

/** A hand-written stand-in for the query builder: records the calls and returns what it is told to. */
function fakeClient(result: { data?: unknown; error?: { message: string } | null }) {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = []
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const op of ['update', 'select', 'eq', 'order']) {
      chain[op] = (...args: unknown[]) => {
        calls.push({ table, op, args })
        return chain
      }
    }
    chain.maybeSingle = async () => ({ data: result.data ?? null, error: result.error ?? null })
    chain.then = (resolve: (value: unknown) => void) => resolve({ data: result.data ?? null, error: result.error ?? null })
    return chain
  }
  const client = { from: (table: string) => builder(table) } as unknown as ListingsClient
  return { client, calls }
}

async function withEnv<T>(env: Record<string, string | undefined>, body: () => Promise<T> | T): Promise<T> {
  const before: Record<string, string | undefined> = {}
  for (const key of Object.keys(env)) before[key] = process.env[key]
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return await body()
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('the postcard stub records a pending claim and never verifies', async () => {
  assert.deepEqual(await postcardStubVerifier.start(claim, property), {
    status: 'pending',
    method: 'postcard',
    message:
      'Thanks. Your claim is recorded. Verification by mailed postcard is planned; until it is available your details stay private.',
  })
  assert.deepEqual(await postcardStubVerifier.confirm(claim, '123456'), {
    ok: false,
    reason: 'Postcard verification is not available yet.',
  })
})

test('the dev verifier marks the claim verified through the client', async () => {
  const { client, calls } = fakeClient({})
  const verifier = createDevAutoVerifier(client, () => new Date('2026-12-17T10:00:00Z'))
  assert.deepEqual(await verifier.start(claim, property), { status: 'verified', method: 'dev-auto' })
  assert.deepEqual(await verifier.confirm(claim, 'anything'), { ok: true })
  assert.deepEqual(calls, [
    {
      table: 'owner_claims',
      op: 'update',
      args: [{ status: 'verified', method: 'dev-auto', verified_at: '2026-12-17T10:00:00.000Z' }],
    },
    { table: 'owner_claims', op: 'eq', args: ['id', 'claim-1'] },
  ])
})

test('the dev verifier throws when the update fails', async () => {
  const { client } = fakeClient({ error: { message: 'boom' } })
  await assert.rejects(() => createDevAutoVerifier(client).start(claim, property), /Could not verify claim claim-1: boom/)
})

test('the factory returns the dev verifier only with the flag AND a local Supabase URL', async () => {
  const { client } = fakeClient({})
  const deps = { serviceClient: () => client }
  const cases: Array<[string | undefined, string | undefined, string]> = [
    ['1', 'http://127.0.0.1:54321', 'dev-auto'],
    ['1', 'http://localhost:54321', 'dev-auto'],
    ['1', 'https://example.supabase.co', 'postcard-stub'],
    ['1', undefined, 'postcard-stub'],
    [undefined, 'http://127.0.0.1:54321', 'postcard-stub'],
    ['0', 'http://127.0.0.1:54321', 'postcard-stub'],
    ['true', 'http://127.0.0.1:54321', 'postcard-stub'],
  ]
  for (const [flag, url, expected] of cases) {
    const id = await withEnv({ LISTINGS_DEV_AUTO_VERIFY: flag, NEXT_PUBLIC_SUPABASE_URL: url }, () => getOwnershipVerifier(deps).id)
    assert.equal(id, expected, `${flag} ${url}`)
  }
})

test('the service client is not created unless the dev verifier is chosen', async () => {
  let created = 0
  const deps = {
    serviceClient: () => {
      created += 1
      return fakeClient({}).client
    },
  }
  await withEnv({ LISTINGS_DEV_AUTO_VERIFY: undefined, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }, () => getOwnershipVerifier(deps))
  assert.equal(created, 0)
})

test('the trust provider returns no badges', async () => {
  assert.equal(getTrustProvider(), noTrustProvider)
  assert.deepEqual(await getTrustProvider().badges({ id: 'l' } as never, property), [])
})

test('the managed rental source filters by owner and orders by address', async () => {
  const row = { id: 'r1', owner_user_id: 'user-1', source_ref: 'rental-9', address_line: '1 Way' }
  const { client, calls } = fakeClient({ data: [row] })
  const source = createSupabaseManagedRentalSource(client)
  assert.deepEqual(await source.listForOwner('user-1'), [row])
  assert.deepEqual(calls, [
    { table: 'managed_rentals', op: 'select', args: ['*'] },
    { table: 'managed_rentals', op: 'eq', args: ['owner_user_id', 'user-1'] },
    { table: 'managed_rentals', op: 'order', args: ['address_line', { ascending: true }] },
  ])
  const one = fakeClient({ data: row })
  assert.deepEqual(await createSupabaseManagedRentalSource(one.client).get('user-1', 'rental-9'), row)
  assert.deepEqual(one.calls.filter((call) => call.op === 'eq').map((call) => call.args), [
    ['owner_user_id', 'user-1'],
    ['source_ref', 'rental-9'],
  ])
  assert.equal(await createSupabaseManagedRentalSource(fakeClient({}).client).get('user-1', 'nope'), null)
  await assert.rejects(() => createSupabaseManagedRentalSource(fakeClient({ error: { message: 'denied' } }).client).get('u', 'r'), /get failed: denied/)
})
