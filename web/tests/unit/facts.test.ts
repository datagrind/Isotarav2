import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factProviders, loadFactSlots } from '../../lib/listings/facts/index.ts'
import type { FactKey, Property } from '../../lib/listings/types.ts'

const KEYS: FactKey[] = [
  'tract_stats',
  'flood_zone',
  'nearby_places',
  'building_size',
  'school_district',
  'rent_estimate',
  'price_estimate',
  'nearby_sales',
]

test('eight slots in order with their statuses', () => {
  assert.deepEqual(factProviders.map((p) => p.key), KEYS)
  assert.deepEqual(
    factProviders.map((p) => p.status),
    ['available', 'available', 'planned', 'planned', 'planned', 'planned', 'planned', 'planned'],
  )
  assert.equal(factProviders[0].label, 'Neighborhood statistics')
  assert.equal(factProviders[1].label, 'Flood zone')
})

test('planned summaries contain no digit and every label and summary is set', () => {
  for (const provider of factProviders) {
    assert.ok(provider.label.length > 0)
    assert.ok(provider.summary.length > 0)
    if (provider.status === 'planned') assert.doesNotMatch(provider.summary, /\d/)
  }
})

test('a home with nothing to look up gives null values and keeps the slot list', async () => {
  const saved = process.env.R2_ENDPOINT
  const savedAccount = process.env.R2_ACCOUNT_ID
  delete process.env.R2_ENDPOINT
  delete process.env.R2_ACCOUNT_ID
  try {
    const slots = await loadFactSlots({ id: 'p', lat: null, lng: null, tract_geoid: null } as unknown as Property)
    assert.deepEqual(slots.map((s) => s.key), KEYS)
    for (const slot of slots) assert.equal(slot.value, null)
  } finally {
    if (saved !== undefined) process.env.R2_ENDPOINT = saved
    if (savedAccount !== undefined) process.env.R2_ACCOUNT_ID = savedAccount
  }
})

test('a provider that throws yields value null', async () => {
  const original = factProviders[1].load
  factProviders[1].load = async () => {
    throw new Error('boom')
  }
  try {
    const slots = await loadFactSlots({ id: 'p', lat: null, lng: null, tract_geoid: null } as unknown as Property)
    assert.equal(slots[1].key, 'flood_zone')
    assert.equal(slots[1].value, null)
    assert.equal(slots[1].status, 'available')
  } finally {
    factProviders[1].load = original
  }
})
