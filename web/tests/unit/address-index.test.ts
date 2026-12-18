import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import { addressStoreConfigured, AddressStoreError, getAddressIndex, getDataPointer, resetAddressStore } from '../../lib/listings/addresses/index.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'
import { buildFixture, RELEASE, writeJson } from './address-fixture.ts'
import type { Fixture } from './address-fixture.ts'

let fixture: Fixture
let standIn: Awaited<ReturnType<typeof startStandIn>>
const saved = { endpoint: process.env.R2_ENDPOINT, account: process.env.R2_ACCOUNT_ID }

function useStandIn(): void {
  process.env.R2_ENDPOINT = standIn.url
  delete process.env.R2_ACCOUNT_ID
  delete process.env.R2_ACCESS_KEY_ID
  delete process.env.R2_SECRET_ACCESS_KEY
  delete process.env.R2_BUCKET
}

before(async () => {
  fixture = await buildFixture()
  await writeJson(join(fixture.root, 'addresses', `v=${RELEASE}`, 'index.json'), {
    built_at: '2030-01-02T03:04:05Z',
    release: RELEASE,
    sources: {
      'us/wa/king': ['CC0-1.0', 10],
      'National Address Database': ['LicenseRef-Public-Domain-US', 500],
      'us/wa/a': ['CC-BY-4.0', 10],
      'broken': 'not a pair',
    },
    totals: { addresses: 520 },
    v: 1,
  })
  await writeJson(join(fixture.root, 'current.json'), { acs: '2024', addresses: RELEASE, buildings: null, places: null })
  standIn = await startStandIn({ root: fixture.root, port: 0 })
})

after(async () => {
  await standIn.close().catch(() => {})
  await rm(fixture.root, { recursive: true, force: true })
  resetAddressStore()
  for (const [name, value] of [['R2_ENDPOINT', saved.endpoint], ['R2_ACCOUNT_ID', saved.account]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

beforeEach(() => {
  useStandIn()
  resetAddressStore()
  standIn.resetStats()
})

describe('getAddressIndex', () => {
  test('reads the index of the current release, sources by addresses then name', async () => {
    const index = await getAddressIndex()
    assert.deepEqual(index, {
      release: RELEASE,
      builtAt: '2030-01-02T03:04:05Z',
      addresses: 520,
      sources: [
        { name: 'National Address Database', license: 'LicenseRef-Public-Domain-US', addresses: 500 },
        { name: 'us/wa/a', license: 'CC-BY-4.0', addresses: 10 },
        { name: 'us/wa/king', license: 'CC0-1.0', addresses: 10 },
      ],
    })
  })

  test('is cached per release: a second call reads nothing', async () => {
    await getAddressIndex()
    const before = standIn.stats().requests
    await getAddressIndex()
    assert.equal(standIn.stats().requests, before)
  })

  test('null when the store is off', async () => {
    delete process.env.R2_ENDPOINT
    resetAddressStore()
    assert.equal(addressStoreConfigured(), false)
    assert.equal(await getAddressIndex(), null)
    assert.equal(await getDataPointer(), null)
  })

  test('null when the release has no index.json', async () => {
    await writeJson(join(fixture.root, 'current.json'), { acs: null, addresses: '2030-02-02.0', buildings: null, places: null })
    try {
      assert.equal(await getAddressIndex(), null)
    } finally {
      await writeJson(join(fixture.root, 'current.json'), { acs: '2024', addresses: RELEASE, buildings: null, places: null })
    }
  })

  test('throws AddressStoreError when the store cannot be reached', async () => {
    process.env.R2_ENDPOINT = 'http://127.0.0.1:1'
    resetAddressStore()
    await assert.rejects(getAddressIndex(), AddressStoreError)
  })
})

describe('getDataPointer', () => {
  test('gives the release and the ACS year', async () => {
    assert.deepEqual(await getDataPointer(), { addresses: RELEASE, acs: '2024' })
  })
})
