import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFloodProvider } from '../../lib/listings/facts/flood.ts'
import type { Property } from '../../lib/listings/types.ts'

type Attrs = { FLD_ZONE: string; ZONE_SUBTY: string | null; SFHA_TF: string }
const answer = (...features: Attrs[]) => async () =>
  new Response(JSON.stringify({ features: features.map((attributes) => ({ attributes })) }), { status: 200 })
const home = (lat: number | null, lng: number | null) => ({ lat, lng }) as Property
const NOW = () => new Date('2026-12-18T10:00:00Z')

async function run(fetchFn: typeof fetch, property = home(38.702011, -121.272522), timeoutMs?: number) {
  return createFloodProvider({ fetch: fetchFn, now: NOW, timeoutMs }).load(property)
}

const SHA = 'FEMA maps this location inside a special flood hazard area: a 1% or greater chance of flooding in any year.'

test('special flood hazard area', async () => {
  const v = await run(answer({ FLD_ZONE: 'AE', ZONE_SUBTY: null, SFHA_TF: 'T' }) as never)
  assert.deepEqual(v, { text: 'Zone AE, special flood hazard area', detail: SHA, source: 'FEMA National Flood Hazard Layer', asOf: '2026-12-18' })
})

test('zone X variants', async () => {
  const moderate = await run(answer({ FLD_ZONE: 'X', ZONE_SUBTY: '0.2 PCT ANNUAL CHANCE FLOOD HAZARD', SFHA_TF: 'F' }) as never)
  assert.equal(moderate?.text, 'Zone X, moderate flood hazard')
  assert.equal(moderate?.detail, 'Outside the special flood hazard area; a 0.2% chance of flooding in any year.')
  const levee = await run(answer({ FLD_ZONE: 'X', ZONE_SUBTY: 'AREA WITH REDUCED FLOOD RISK DUE TO LEVEE', SFHA_TF: 'F' }) as never)
  assert.equal(levee?.text, 'Zone X, reduced flood risk due to a levee')
  assert.equal(levee?.detail, undefined)
  const minimal = await run(answer({ FLD_ZONE: 'X', ZONE_SUBTY: 'AREA OF MINIMAL FLOOD HAZARD', SFHA_TF: 'F' }) as never)
  assert.equal(minimal?.text, 'Zone X, minimal flood hazard')
  assert.equal(minimal?.detail, 'Outside the special flood hazard area.')
})

test('zone D, unknown zone, not included, open water', async () => {
  const d = await run(answer({ FLD_ZONE: 'D', ZONE_SUBTY: null, SFHA_TF: 'F' }) as never)
  assert.equal(d?.text, 'Zone D, flood hazard not determined')
  const other = await run(answer({ FLD_ZONE: 'B', ZONE_SUBTY: null, SFHA_TF: 'F' }) as never)
  assert.equal(other?.text, 'Zone B')
  assert.equal(other?.detail, undefined)
  assert.equal(await run(answer({ FLD_ZONE: 'AREA NOT INCLUDED', ZONE_SUBTY: null, SFHA_TF: 'F' }) as never), null)
  assert.equal(await run(answer({ FLD_ZONE: 'OPEN WATER', ZONE_SUBTY: null, SFHA_TF: 'F' }) as never), null)
})

test('second feature with SFHA_TF T wins; no feature gives null', async () => {
  const v = await run(
    answer(
      { FLD_ZONE: 'X', ZONE_SUBTY: 'AREA OF MINIMAL FLOOD HAZARD', SFHA_TF: 'F' },
      { FLD_ZONE: 'AO', ZONE_SUBTY: null, SFHA_TF: 'T' },
    ) as never,
  )
  assert.equal(v?.text, 'Zone AO, special flood hazard area')
  assert.equal(await run(answer() as never), null)
})

test('failures give null', async () => {
  assert.equal(await run((async () => new Response(JSON.stringify({ error: { code: 500 } }), { status: 200 })) as never), null)
  assert.equal(await run((async () => new Response('{}', { status: 500 })) as never), null)
  assert.equal(await run((async () => new Response('not json', { status: 200 })) as never), null)
  assert.equal(await run((async () => { throw new Error('reset') }) as never), null)
})

test('a fetch that never answers is cut at timeoutMs', async () => {
  const never = ((_url: unknown, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })) as never
  const started = Date.now()
  assert.equal(await run(never, home(38.7, -121.27), 20), null)
  assert.ok(Date.now() - started < 1000)
})

test('no request for missing or out-of-range coordinates, or when switched off', async () => {
  let calls = 0
  const counting = (async () => {
    calls++
    return new Response('{"features":[]}')
  }) as never
  for (const [lat, lng] of [[null, -121], [38, null], [Number.NaN, -121], [16.9, -121], [72.1, -121], [38, -63.9], [38, -180.1], [38, 121]] as const) {
    assert.equal(await run(counting, home(lat, lng)), null)
  }
  assert.equal(calls, 0)
  process.env.LISTINGS_FLOOD_ZONE = '0'
  try {
    assert.equal(await run(counting), null)
  } finally {
    delete process.env.LISTINGS_FLOOD_ZONE
  }
  assert.equal(calls, 0)
})

test('the exact request', async () => {
  let seen = ''
  let init: (RequestInit & { next?: unknown }) | undefined
  await run((async (url: string, i: RequestInit) => {
    seen = String(url)
    init = i
    return new Response('{"features":[]}')
  }) as never, home(38.7020114, -121.2725226))
  assert.equal(
    seen,
    'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?f=json&geometry=-121.27252,38.70201&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF&returnGeometry=false',
  )
  assert.deepEqual(init?.next, { revalidate: 2592000 })
  assert.ok(init?.signal)
})
