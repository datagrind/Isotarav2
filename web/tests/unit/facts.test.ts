import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factProviders, loadFactSlots } from '../../lib/listings/facts/index.ts'
import type { FactKey, Property } from '../../lib/listings/types.ts'

const KEYS: FactKey[] = ['rent_estimate', 'price_estimate', 'school_district', 'flood_zone', 'nearby_sales']

test('five slots, keyed as FactKey, all planned with no value', async () => {
  const property = { id: 'p' } as Property
  const slots = await loadFactSlots(property)
  assert.deepEqual(slots.map((slot) => slot.key), KEYS)
  assert.equal(factProviders.length, 5)
  for (const slot of slots) {
    assert.equal(slot.status, 'planned')
    assert.equal(slot.value, null)
    assert.ok(slot.label.length > 0)
    assert.ok(slot.summary.length > 0)
    assert.doesNotMatch(slot.summary, /\d/)
  }
})
