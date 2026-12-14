import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createSigner } from '../server/passport.ts'
import type { Data } from '../src/model.ts'

function tenant(): Data {
  return {
    user: { name: 'Private Profile', role: 'tenant', email: 'private@example.com', demo: true },
    properties: [{ id: 'p', name: 'Maple Court', address: '7 Elm', image: 1 }],
    units: [
      {
        id: 'u',
        name: 'A',
        propertyId: 'p',
        tenant: 'Lee',
        rent: 90500,
        linked: true,
        start: '2024-01-15',
        end: '2024-12-15',
      },
    ],
    payments: [],
    disputes: [],
    tickets: [],
    messages: [],
    expenses: [],
  }
}

test('a browser can verify a saved passport after restart and detect changes', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'passport-'))
  const path = join(directory, 'test.db')
  let db = new DatabaseSync(path)
  t.after(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const signer = createSigner(db)
  const { payload, signature } = signer.sign(tenant(), '2024-01', '2024-12')
  db.close()
  db = new DatabaseSync(path)
  const restored = createSigner(db)
  assert.equal(restored.publicKey(), signer.publicKey())
  const key = await crypto.subtle.importKey(
    'spki',
    Buffer.from(restored.publicKey(), 'base64'),
    'Ed25519',
    false,
    ['verify'],
  )
  const verify = () =>
    crypto.subtle.verify(
      'Ed25519',
      key,
      Buffer.from(signature, 'base64'),
      Buffer.from(JSON.stringify(payload)),
    )
  assert.equal(await verify(), true)
  payload.monthlyRent++
  assert.equal(await verify(), false)
})

test('only disclosed fields from the selected lease and months appear in chronological order', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const data = tenant()
  const payment = {
    id: 'private',
    unitId: 'u',
    month: '2024-02',
    date: '2024-02-01',
    amount: 20000,
    note: 'private memo',
    method: 'Cash',
    created: '2024-02-01T00:00:00Z',
  }
  const dispute = {
    id: 'private',
    unitId: 'u',
    month: '2024-01',
    reason: 'Missing payment',
    created: '2024-02-02T00:00:00Z',
  }
  data.payments = [
    payment,
    { ...payment, month: '2024-01', date: '2024-02-02', voidReason: 'Duplicate' },
    { ...payment, month: '2024-01' },
    { ...payment, unitId: 'other' },
    { ...payment, month: '2024-03' },
  ]
  data.disputes = [
    { ...dispute, month: '2024-02' },
    { ...dispute, response: 'Fixed', resolved: '2024-02-04T00:00:00Z' },
    { ...dispute, unitId: 'other' },
    { ...dispute, month: '2024-03' },
  ]
  const { payload } = createSigner(db).sign(data, '2024-01', '2024-02')
  assert.deepEqual(payload, {
    version: 1,
    issued: payload.issued,
    demo: true,
    tenant: 'Lee',
    property: 'Maple Court',
    address: '7 Elm',
    unit: 'A',
    monthlyRent: 90500,
    from: '2024-01',
    to: '2024-02',
    payments: [
      { month: '2024-01', date: '2024-02-01', amount: 20000, method: 'Cash' },
      { month: '2024-01', date: '2024-02-02', amount: 20000, method: 'Cash', voidReason: 'Duplicate' },
      { month: '2024-02', date: '2024-02-01', amount: 20000, method: 'Cash' },
    ],
    disputes: [
      {
        month: '2024-01',
        reason: dispute.reason,
        created: dispute.created,
        response: 'Fixed',
        resolved: '2024-02-04T00:00:00Z',
      },
      { month: '2024-02', reason: dispute.reason, created: dispute.created },
    ],
  })
})

test('only linked tenants can sign valid lease months through the current Los Angeles month', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2024-05-01T05:00:00Z') })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const { sign } = createSigner(db)
  const data = tenant()
  assert.doesNotThrow(() => sign(data, '2024-04', '2024-04'))
  for (const [from, to] of [
    ['2024-04', '2024-05'],
    ['2023-12', '2024-01'],
    ['2024-03', '2024-01'],
    ['2024-00', '2024-02'],
    ['2024-01', '2024-13'],
    ['2024-1', '2024-02'],
  ]) {
    assert.throws(() => sign(data, from, to))
  }
  data.units[0].end = '2024-03-31'
  assert.throws(() => sign(data, '2024-01', '2024-04'))
  data.user.role = 'owner'
  assert.throws(() => sign(data, '2024-01', '2024-02'))
  data.user.role = 'tenant'
  data.units[0].linked = false
  assert.throws(() => sign(data, '2024-01', '2024-02'))
})
