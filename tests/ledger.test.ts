import test from 'node:test'
import assert from 'node:assert/strict'
import { journal, totals, journalCsv } from '../src/ledger.ts'

const unit = {
  id: 'u1',
  propertyId: 'p1',
  name: '2B',
  tenant: 'Lee',
  rent: 100000,
  linked: true,
  start: '2025-01-01',
  end: '2026-12-31',
}
const payment = {
  id: 'a',
  unitId: unit.id,
  month: '2025-12',
  date: '2026-01-01',
  amount: 3099,
  method: 'Cash',
  note: '',
  created: '2026-01-02T00:00:00Z',
}
const expense = {
  id: 'd',
  propertyId: 'p1',
  date: '2026-01-03',
  amount: 4999,
  category: 'Water',
  note: '=1+1',
}
const records = {
  units: [unit],
  properties: [
    { id: 'p1', name: 'Elm, "West"', address: 'Main', image: 1 },
    { id: 'p2', name: 'Oak', address: 'Ocean', image: 2 },
  ],
  payments: [
    payment,
    { ...payment, id: 'b', voidReason: 'Duplicate' },
    { ...payment, id: 'c', date: '2025-12-31' },
  ],
  expenses: [expense, { ...expense, id: 'e', propertyId: 'p2' }],
}

test('cash basis uses receipt date and scopes expenses and rent by property', () => {
  const rows = journal(records, '2026-01', 'p1')
  assert.deepEqual(
    rows.map((r) => r.id),
    ['d', 'b', 'a'],
  )
  assert.deepEqual(totals(rows), { income: 3099, expenses: 4999, net: -1900 })
  assert.equal(totals(journal(records, '2025')).net, 3099)
  assert.equal(totals(journal(records, '', 'p2')).net, -4999)
  assert.equal(totals(journal(records)).net, -3800)
})

test('CSV keeps reversal trail with zero impact, escapes quotes and protects formula cells', () => {
  const csv = journalCsv(journal(records))
  assert.ok(csv.includes('"Elm, ""West"""'))
  assert.ok(csv.includes('30.99,0.00,"","Duplicate"'))
  assert.ok(csv.includes('49.99,-49.99,"\'=1+1"'))
})
