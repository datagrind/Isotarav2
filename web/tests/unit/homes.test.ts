import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AddressHit } from '../../lib/listings/addresses/index.ts'
import { addressKey } from '../../lib/listings/addresses/key.ts'
import { discardHome, findOrCreateHome } from '../../lib/listings/homes.ts'
import type { HomeDeps, HomeInput } from '../../lib/listings/homes.ts'
import type { Property } from '../../lib/listings/types.ts'

type Query = { table: string; op: 'select' | 'insert'; filters: [string, string, unknown][]; row: Record<string, unknown> | null }
type Reply = { data: unknown; error: { code?: string; message?: string } | null }
type Handler = (query: Query) => Reply | Promise<Reply>

/** A tiny stand-in for the Supabase client: records every query and answers from `handlers`. */
function fakeService(handlers: Record<string, Handler>) {
  const queries: Query[] = []
  const service = {
    from(table: string) {
      const query: Query = { table, op: 'select', filters: [], row: null }
      const builder: any = {
        select: () => builder,
        eq: (column: string, value: unknown) => (query.filters.push(['eq', column, value]), builder),
        in: (column: string, value: unknown) => (query.filters.push(['in', column, value]), builder),
        limit: () => builder,
        single: () => builder,
        insert: (row: Record<string, unknown>) => ((query.op = 'insert'), (query.row = row), builder),
        then: (resolve: (value: Reply) => unknown, reject: (reason: unknown) => unknown) => {
          queries.push(query)
          const handler = handlers[`${table}.${query.op}`]
          return Promise.resolve(handler ? handler(query) : { data: [], error: null }).then(resolve, reject)
        },
      }
      return builder
    },
  }
  return { service: service as unknown as HomeDeps['service'], queries }
}

const ok = (data: unknown): Reply => ({ data, error: null })
const zipInfo = (cities: [string, string][], state = 'CA') => ({
  zip: '92101', state, countyFips: '06073', county: 'San Diego County',
  cities: cities.map(([slug, name]) => ({ slug, name })),
})

function hitAt(over: Partial<AddressHit> = {}): AddressHit {
  return {
    state: 'CA', citySlug: 'san-diego', city: 'San Diego', countyFips: '06073', county: 'San Diego County',
    key: '123-main-st', number: '123', street: 'Main Street', addressLine: '123 Main Street', addressSlug: '123-main-street',
    zip: '92101', lat: 32.7, lon: -117.1, units: 1, tractGeoid: '06073005000', src: 'NAD', ...over,
  }
}

function deps(options: {
  handlers?: Record<string, Handler>
  zip?: ReturnType<typeof zipInfo> | null | Error
  hits?: Record<string, AddressHit | Error>
  configured?: boolean
}) {
  const { service, queries } = fakeService({
    'properties.insert': (q) => ok({ id: 'new-id', ...q.row, city_slug: 'san-diego' }),
    ...options.handlers,
  })
  const lookups: string[] = []
  const value: HomeDeps = {
    service,
    userId: 'user-1',
    addresses: {
      addressStoreConfigured: () => options.configured ?? true,
      lookupZip: async () => {
        if (options.zip instanceof Error) throw options.zip
        return options.zip === undefined ? zipInfo([['san-diego', 'San Diego']]) : options.zip
      },
      findAddress: async (_state, city) => {
        lookups.push(city)
        const result = options.hits?.[city] ?? null
        if (result instanceof Error) throw result
        return result
      },
      addressKey,
    },
  }
  return { deps: value, queries, lookups }
}

const input = (over: Partial<HomeInput> = {}): HomeInput => ({ addressLine: '123 Main St', unit: null, zip: '92101', ...over })
const inserted = (queries: Query[]) => queries.find((q) => q.op === 'insert')

test('an address that makes no slug is refused before anything is read', async () => {
  const t = deps({})
  for (const addressLine of ['!!!', '   ']) {
    const result = await findOrCreateHome(t.deps, input({ addressLine }))
    assert.deepEqual(result, {
      ok: false, field: 'address_line',
      message: 'We could not make a page address from that. Check the street address and unit.',
    })
  }
  assert.equal(t.queries.length, 0)
})

test('a ZIP lookup that fails, and an unknown ZIP', async () => {
  const failed = await findOrCreateHome(deps({ zip: new Error('down') }).deps, input())
  assert.deepEqual(failed, { ok: false, field: null, message: 'We could not check that ZIP code. Try again in a moment.' })

  const unknown = await findOrCreateHome(deps({ zip: null }).deps, input({ zip: '00000' }))
  assert.deepEqual(unknown, { ok: false, field: 'zip', message: 'We do not know the ZIP code 00000. Check it and try again.' })

  const noCity = await findOrCreateHome(deps({ zip: zipInfo([]) }).deps, input())
  assert.equal(noCity.ok, false)
  assert.equal(!noCity.ok && noCity.field, 'zip')
})

test('a state hint that disagrees with the ZIP is refused', async () => {
  const t = deps({})
  const result = await findOrCreateHome(t.deps, input({ state: 'tx' }))
  assert.deepEqual(result, { ok: false, field: 'zip', message: 'ZIP code 92101 is not in TX. Check the ZIP code.' })
  assert.equal(inserted(t.queries), undefined)
  const same = await findOrCreateHome(t.deps, input({ state: 'ca' }))
  assert.equal(same.ok, true)
})

test('an existing row is returned without a file lookup or an insert', async () => {
  const row = { id: 'p1', city_slug: 'san-diego', address_slug: '123-main-street' }
  const t = deps({ handlers: { 'properties.select': () => ok([row]) } })
  const result = await findOrCreateHome(t.deps, input())
  assert.deepEqual(result, { ok: true, property: row, created: false })
  assert.equal(inserted(t.queries), undefined)
  assert.deepEqual(t.lookups, [])
  const filters = t.queries[0].filters
  assert.deepEqual(filters.find((f) => f[1] === 'address_key'), ['eq', 'address_key', '123-main-st'])
  assert.deepEqual(filters.find((f) => f[1] === 'state'), ['eq', 'state', 'CA'])
})

test('the existing row of the earliest candidate city wins', async () => {
  const rows = [
    { id: 'second', city_slug: 'la-mesa' },
    { id: 'first', city_slug: 'san-diego' },
  ]
  const t = deps({
    zip: zipInfo([['san-diego', 'San Diego'], ['la-mesa', 'La Mesa']]),
    handlers: { 'properties.select': () => ok(rows) },
  })
  const result = await findOrCreateHome(t.deps, input())
  assert.equal(result.ok && result.property.id, 'first')
})

test('a hit inserts an overture row with the file spelling, county code, tract and coordinates', async () => {
  const t = deps({ hits: { 'san-diego': hitAt() } })
  const result = await findOrCreateHome(t.deps, input({ unit: 'Apt 4' }))
  assert.equal(result.ok && result.created, true)
  assert.deepEqual(inserted(t.queries)?.row, {
    source: 'overture', created_by: 'user-1', state: 'CA', city: 'San Diego', zip: '92101',
    address_line: '123 Main Street', unit: 'Apt 4', county: 'San Diego County', county_fips: '06073',
    tract_geoid: '06073005000', lat: 32.7, lng: -117.1,
  })
  assert.deepEqual(t.lookups, ['san-diego'])
})

test('the hint city is tried first, and a hit in a later city is still found', async () => {
  const t = deps({
    zip: zipInfo([['san-diego', 'San Diego'], ['la-mesa', 'La Mesa']]),
    hits: { 'la-mesa': hitAt({ citySlug: 'la-mesa', city: 'La Mesa' }) },
  })
  const result = await findOrCreateHome(t.deps, input({ citySlug: 'la-mesa' }))
  assert.equal(result.ok && result.created, true)
  assert.equal(inserted(t.queries)?.row?.city, 'La Mesa')
  const inFilter = t.queries[0].filters.find((f) => f[0] === 'in')
  assert.deepEqual(inFilter?.[2], ['la-mesa', 'san-diego'])

  const later = deps({
    zip: zipInfo([['san-diego', 'San Diego'], ['la-mesa', 'La Mesa']]),
    hits: { 'la-mesa': hitAt({ citySlug: 'la-mesa', city: 'La Mesa' }) },
  })
  await findOrCreateHome(later.deps, input({ citySlug: 'chula-vista' }))
  assert.equal(inserted(later.queries)?.row?.city, 'La Mesa', 'a hint outside the ZIP is only a candidate; the hit wins')
  assert.deepEqual(later.lookups.sort(), ['chula-vista', 'la-mesa', 'san-diego'])
})

test('a bad hint slug is ignored', async () => {
  const t = deps({})
  await findOrCreateHome(t.deps, input({ citySlug: 'Bad Slug!' }))
  assert.deepEqual(t.lookups, ['san-diego'])
})

test('no hit inserts a user row in the hint city when it is one of the ZIP cities, else in the first city', async () => {
  const cities: [string, string][] = [['san-diego', 'San Diego'], ['la-mesa', 'La Mesa']]
  const hinted = deps({ zip: zipInfo(cities) })
  await findOrCreateHome(hinted.deps, input({ citySlug: 'la-mesa', unit: '' }))
  assert.deepEqual(inserted(hinted.queries)?.row, {
    source: 'user', created_by: 'user-1', state: 'CA', city: 'La Mesa', zip: '92101',
    address_line: '123 Main St', county: 'San Diego County', county_fips: '06073',
  })
  const other = deps({ zip: zipInfo(cities) })
  await findOrCreateHome(other.deps, input({ citySlug: 'elsewhere' }))
  assert.equal(inserted(other.queries)?.row?.city, 'San Diego')
})

test('a hit without a ZIP takes the typed ZIP', async () => {
  const t = deps({ hits: { 'san-diego': hitAt({ zip: '' }) } })
  await findOrCreateHome(t.deps, input({ zip: '92102' }))
  assert.equal(inserted(t.queries)?.row?.zip, '92102')
})

test('a failing select or file lookup is a plain "could not look up" refusal', async () => {
  const message = 'We could not look up that address. Try again in a moment.'
  const selectFails = deps({ handlers: { 'properties.select': () => ({ data: null, error: { message: 'boom' } }) } })
  assert.deepEqual(await findOrCreateHome(selectFails.deps, input()), { ok: false, field: null, message })
  const fileFails = deps({ hits: { 'san-diego': new Error('store down') } })
  assert.deepEqual(await findOrCreateHome(fileFails.deps, input()), { ok: false, field: null, message })
  assert.equal(inserted(fileFails.queries), undefined)
})

test('a unique violation returns the row that won', async () => {
  let selects = 0
  const winner = { id: 'winner', city_slug: 'san-diego' }
  const t = deps({
    handlers: {
      'properties.select': () => ok(++selects === 1 ? [] : [winner]),
      'properties.insert': () => ({ data: null, error: { code: '23505', message: 'duplicate key' } }),
    },
  })
  const result = await findOrCreateHome(t.deps, input())
  assert.deepEqual(result, { ok: true, property: winner, created: false })

  const lost = deps({ handlers: { 'properties.insert': () => ({ data: null, error: { code: '23505', message: 'duplicate key' } }) } })
  const none = await findOrCreateHome(lost.deps, input())
  assert.deepEqual(none, { ok: false, field: null, message: 'We could not add that address. Check it and try again.' })
})

test('the daily cap is shown as a sentence on the address field; other failures never show database text', async () => {
  const capped = deps({
    handlers: { 'properties.insert': () => ({ data: null, error: { code: '23514', message: 'You can add at most 20 new addresses a day' } }) },
  })
  assert.deepEqual(await findOrCreateHome(capped.deps, input()), {
    ok: false, field: 'address_line',
    message: 'You have added 20 new addresses in the last day, the most an account can add. Try again tomorrow.',
  })
  const other = deps({ handlers: { 'properties.insert': () => ({ data: null, error: { code: '42501', message: 'permission denied for table' } }) } })
  assert.deepEqual(await findOrCreateHome(other.deps, input()), {
    ok: false, field: null, message: 'We could not add that address. Check it and try again.',
  })
})

test('with no address store, a Phase 1 market row supplies the ZIP', async () => {
  const market = { zip: '95610', city: 'Citrus Heights', city_slug: 'citrus-heights', state: 'CA', county: 'Sacramento', active: true }
  const t = deps({
    zip: null,
    configured: false,
    handlers: { 'markets.select': () => ok([market]) },
  })
  const result = await findOrCreateHome(t.deps, input({ zip: '95610' }))
  assert.equal(result.ok && result.created, true)
  assert.deepEqual(inserted(t.queries)?.row, {
    source: 'user', created_by: 'user-1', state: 'CA', city: 'Citrus Heights', zip: '95610',
    address_line: '123 Main St', county: 'Sacramento County', county_fips: null,
  })

  const already = deps({ zip: null, configured: false, handlers: { 'markets.select': () => ok([{ ...market, county: 'Sacramento County' }]) } })
  await findOrCreateHome(already.deps, input({ zip: '95610' }))
  assert.equal(inserted(already.queries)?.row?.county, 'Sacramento County')

  const empty = deps({ zip: null, configured: false, handlers: { 'markets.select': () => ok([{ ...market, county: '' }]) } })
  await findOrCreateHome(empty.deps, input({ zip: '95610' }))
  assert.equal(inserted(empty.queries)?.row?.county, null)

  const noMarket = deps({ zip: null, configured: false })
  const refused = await findOrCreateHome(noMarket.deps, input({ zip: '00000' }))
  assert.equal(!refused.ok && refused.field, 'zip')

  const configured = deps({ zip: null, configured: true, handlers: { 'markets.select': () => ok([market]) } })
  const unknown = await findOrCreateHome(configured.deps, input({ zip: '95610' }))
  assert.equal(unknown.ok, false, 'markets are read only when the store is off')
})

/** A service whose rpc is recorded and answered by `answer`. */
function rpcService(answer: () => Reply | Promise<Reply>) {
  const calls: { fn: string; args: unknown }[] = []
  const service = {
    from() {
      throw new Error('discardHome must not read or write a table')
    },
    rpc(fn: string, args: unknown) {
      calls.push({ fn, args })
      return Promise.resolve(answer())
    },
  }
  return { deps: { service, userId: 'user-1' } as unknown as HomeDeps, calls }
}

const home = (created: boolean) => ({ property: { id: 'home-1' } as Property, created })

test('discardHome: a home that already existed makes no query and returns false', async () => {
  const t = rpcService(() => ok(true))
  assert.equal(await discardHome(t.deps, home(false)), false)
  assert.equal(t.calls.length, 0)
})

test('discardHome: a created home is discarded with one call of discard_home for the home and the user', async () => {
  const t = rpcService(() => ok(true))
  assert.equal(await discardHome(t.deps, home(true)), true)
  assert.deepEqual(t.calls, [{ fn: 'discard_home', args: { p_property_id: 'home-1', p_user_id: 'user-1' } }])

  const kept = rpcService(() => ok(false))
  assert.equal(await discardHome(kept.deps, home(true)), false, 'the database refused to delete')
  assert.equal(kept.calls.length, 1)
})

test('discardHome: an error answer and a thrown exception both give false without throwing', async () => {
  const failed = rpcService(() => ({ data: null, error: { code: '42501', message: 'permission denied' } }))
  assert.equal(await discardHome(failed.deps, home(true)), false)

  const thrown = rpcService(() => {
    throw new Error('network down')
  })
  assert.equal(await discardHome(thrown.deps, home(true)), false)

  const rejected = rpcService(() => Promise.reject(new Error('rejected')))
  assert.equal(await discardHome(rejected.deps, home(true)), false)
})
