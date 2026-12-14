import test from 'node:test'
import assert from 'node:assert/strict'
import { mutate, project } from '../server/domain.ts'
import type { Action, Data } from '../src/model.ts'

const owner: Data['user'] = { name: 'Morgan', role: 'owner', email: 'm@example.com', demo: false }
const tenant: Data['user'] = { name: 'Robin', role: 'tenant', email: 'r@example.com', demo: false }
const property = { type: 'property', name: 'Rose', address: '12 Maple', image: 0 } as const

function setup() {
  const data: Data = {
    user: owner,
    properties: [],
    units: [],
    payments: [],
    disputes: [],
    expenses: [],
    tickets: [],
    messages: [],
  }
  const act = (action: Action) => mutate(data, owner, '', action)
  act(property)
  const propertyId = data.properties[0].id
  for (const name of ['A', 'B']) act({ type: 'unit', propertyId, name })
  const unitId = data.units[0].id
  const other = data.units[1].id
  const lease = {
    type: 'lease',
    unitId,
    tenant: tenant.name,
    rent: 120000,
    start: '2024-01-19',
    end: '2024-03-02',
  } as const
  act(lease)
  data.units[0].linked = true
  const pay = {
    type: 'payment',
    unitId,
    month: '2024-01',
    date: '2024-01-19',
    method: 'Cash',
    amount: 80000,
    note: 'private',
  } as const
  const ticket = {
    type: 'ticket',
    unitId,
    propertyId,
    title: 'Light',
    description: 'Flickers',
    priority: 'High',
  } as const
  const dispute = { type: 'dispute', unitId, month: pay.month, reason: 'Missing payment' } as const
  const resident = (action: Action) => mutate(data, tenant, unitId, action)
  return { data, act, resident, propertyId, unitId, other, lease, pay, ticket, dispute }
}

test('partial payments, corrections and inclusive lease months', () => {
  const { act, data, lease, pay } = setup()
  assert.throws(() => act({ ...lease, rent: 5 }))
  act(pay)
  assert.throws(() => act({ ...pay, amount: 40001 }))
  act({ ...pay, amount: 40000 })
  const correction = { type: 'void', paymentId: data.payments[0].id, reason: 'Duplicate receipt' } as const
  act(correction)
  assert.throws(() => act({ ...correction, reason: 'Override' }))
  act(pay)
  act({ ...pay, month: '2024-03', date: '2024-03-01' })
  assert.equal(data.payments.length, 4)
  assert.equal(data.payments[0].voidReason, correction.reason)
  assert.equal(data.payments[0].amount, pay.amount)
})

test('invalid data leaves workspace untouched', () => {
  const { data, act, other, pay, lease, propertyId } = setup()
  const before = structuredClone(data)
  const bad: Action[] = [
    { ...property, image: 6 },
    { ...property, image: 1.5 },
    { ...property, name: '  ' },
    { type: 'unit', name: ' a ', propertyId },
    { ...lease, unitId: other, end: '2023-12-01' },
    { ...lease, unitId: other, start: '2024-02-30' },
    { ...pay, unitId: other },
    { ...pay, date: '9999-02-01' },
    { ...pay, date: '2024-2-1' },
    { ...pay, method: '' },
    ...['2023-12', '2024-04', '2024-00', '2024-13'].map((month) => ({ ...pay, month })),
    ...[-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN].map((amount) => ({ ...pay, amount })),
    { type: 'expense', propertyId: 'missing', amount: 5, date: pay.date, category: 'Tax', note: '' },
    { type: 'message', unitId: pay.unitId, text: null } as unknown as Action,
  ]
  for (const action of bad) assert.throws(() => act(action))
  assert.deepEqual(data, before)
})

test('disputes can cover a missing payment and preserve the response', () => {
  const { act, resident, data, dispute } = setup()
  assert.throws(() => act(dispute))
  resident(dispute)
  assert.throws(() => resident(dispute))
  const resolve = { type: 'resolve', disputeId: data.disputes[0].id, response: 'Receipt confirmed' } as const
  assert.throws(() => resident(resolve))
  act(resolve)
  assert.throws(() => act(resolve))
  assert.equal(data.disputes[0].response, resolve.response)
  assert.ok(data.disputes[0].resolved)
})

test('tenant access excludes private notes, other units, property requests and financial actions', () => {
  const { act, resident, data, unitId, propertyId, other, pay, lease, dispute, ticket } = setup()
  act({ ...property, name: 'Elsewhere' })
  act({ ...lease, unitId: other, tenant: 'Alex' })
  data.units[1].linked = true
  act(pay)
  act({ ...pay, unitId: other })
  act({ ...ticket, unitId: '' })
  act({ ...ticket, unitId: other })
  act({ type: 'message', unitId: other, text: 'private' })
  mutate(data, { ...tenant, name: 'Alex' }, other, { ...dispute, unitId: other })
  const expense = {
    type: 'expense',
    propertyId,
    date: pay.date,
    category: 'Tax',
    amount: 45,
    note: 'private',
  } as const
  act(expense)
  const denied: Action[] = [
    property,
    { type: 'unit', propertyId, name: 'C' },
    lease,
    pay,
    expense,
    { type: 'void', paymentId: data.payments[0].id, reason: 'Error' },
    { ...dispute, unitId: other },
    { ...ticket, unitId: '' },
    { ...ticket, unitId: other },
    { ...ticket, propertyId: data.properties[1].id },
    { type: 'updateTicket', ticketId: data.tickets[1].id, status: 'Open', text: 'Hello' },
    { type: 'message', unitId: other, text: 'Hello' },
    { type: 'read', unitId: other },
  ]
  for (const action of denied) assert.throws(() => resident(action))
  assert.throws(() => project(data, tenant, ''))
  assert.deepEqual(project(data, tenant, unitId), {
    user: tenant,
    properties: [data.properties[0]],
    units: [data.units[0]],
    payments: [{ ...data.payments[0], note: '' }],
    expenses: [],
    disputes: [],
    messages: [],
    tickets: [],
  })
  assert.equal(project(data, owner, '').payments[0].note, 'private')
})

test('tenant can comment while owner controls request status', () => {
  const { act, resident, data, ticket } = setup()
  resident(ticket)
  const update = {
    type: 'updateTicket',
    ticketId: data.tickets[0].id,
    status: 'In progress',
    text: '',
  } as const
  assert.throws(() => resident({ ...update, text: 'Start' }))
  act(update)
  resident({ ...update, text: 'Available today' })
  assert.equal(data.tickets[0].status, 'In progress')
  assert.deepEqual(
    data.tickets[0].updates.map((u) => u.author),
    [owner.name, tenant.name],
  )
})

test('read receipts apply to incoming messages in one thread', () => {
  const { act, resident, data, unitId, other, lease } = setup()
  act({ ...lease, unitId: other, tenant: 'Alex' })
  act({ type: 'message', unitId, text: 'Hello' })
  resident({ type: 'message', unitId, text: 'Hi' })
  act({ type: 'message', unitId: other, text: 'Hello' })
  resident({ type: 'read', unitId })
  assert.deepEqual(
    data.messages.map((m) => m.read),
    [true, false, false],
  )
  act({ type: 'read', unitId })
  assert.deepEqual(
    data.messages.map((m) => m.read),
    [true, true, false],
  )
})

test('rent periods and posting dates advance at Los Angeles midnight', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2024-02-01T07:59:59Z') })
  const { act, pay } = setup()
  assert.throws(() => act({ ...pay, month: '2024-02' }))
  assert.throws(() => act({ ...pay, date: '2024-02-01' }))
  t.mock.timers.tick(1000)
  act({ ...pay, month: '2024-02', date: '2024-02-01' })
})

test('renting a vacant unit does not expose pre-lease maintenance', () => {
  const { act, data, other, ticket, lease } = setup()
  act({ ...ticket, unitId: other })
  assert.throws(() => act({ type: 'message', unitId: other, text: 'Not addressed to the future tenant' }))
  act({ ...lease, unitId: other })
  data.units[1].linked = true
  assert.equal(project(data, tenant, other).tickets.length, 0)
  assert.throws(() =>
    mutate(data, tenant, other, {
      type: 'updateTicket',
      ticketId: data.tickets[0].id,
      text: 'test',
      status: 'Open',
    }),
  )
  act({ ...ticket, unitId: other, title: 'New repair' })
  assert.deepEqual(
    project(data, tenant, other).tickets.map((t) => t.title),
    ['New repair'],
  )
})
