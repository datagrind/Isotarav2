import assert from 'node:assert/strict'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import {
  addressKey,
  addressStoreConfigured,
  AddressStoreError,
  addressStoreStats,
  findAddress,
  getCityInfo,
  lookupZip,
  resetAddressStore,
  resetAddressStoreStats,
  searchAddresses,
  suggestAddresses,
} from '../../lib/listings/addresses/index.ts'
import { MAX_CACHED_FOOTERS, openFile, resetRowGroupReads, rowGroupReadCount } from '../../lib/listings/addresses/parquet.ts'
import { currentRelease, POINTER_RETRY_MS, POINTER_TTL_MS, setStoreClock, withLimit } from '../../lib/listings/addresses/store.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'
import { buildFixture, KING, RELEASE, SNOHOMISH, writeJson } from './address-fixture.ts'
import type { Fixture } from './address-fixture.ts'

let fixture: Fixture
let standIn: Awaited<ReturnType<typeof startStandIn>>
const savedEnv = { endpoint: process.env.R2_ENDPOINT, account: process.env.R2_ACCOUNT_ID }

function useStandIn(): void {
  process.env.R2_ENDPOINT = standIn.url
  delete process.env.R2_ACCOUNT_ID
  delete process.env.R2_ACCESS_KEY_ID
  delete process.env.R2_SECRET_ACCESS_KEY
  delete process.env.R2_BUCKET
}

before(async () => {
  fixture = await buildFixture()
  standIn = await startStandIn({ root: fixture.root, port: 0 })
})

after(async () => {
  await standIn.close().catch(() => {})
  await rm(fixture.root, { recursive: true, force: true })
  resetAddressStore()
  for (const [name, value] of [['R2_ENDPOINT', savedEnv.endpoint], ['R2_ACCOUNT_ID', savedEnv.account]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

beforeEach(() => {
  useStandIn()
  resetAddressStore()
  resetAddressStoreStats()
  resetRowGroupReads()
  standIn.resetStats()
})

/** Reads once so the pointer, the manifest and the footers are cached, then zeroes the counters. */
async function warm(): Promise<void> {
  await findAddress('WA', 'bothell', '7501-sunrise-blvd')
  await findAddress('WA', 'mill-creek', '4242-alder-dr')
  resetAddressStoreStats()
  resetRowGroupReads()
  standIn.resetStats()
}

function rowsOf(fips: string) {
  return fixture.rows.get(fips)!
}

describe('findAddress', () => {
  test('finds an address with every field', async () => {
    const hit = await findAddress('WA', 'bothell', '7501-sunrise-blvd')
    assert.deepEqual(hit, {
      state: 'WA',
      citySlug: 'bothell',
      city: 'Bothell',
      countyFips: KING,
      county: 'King County',
      key: '7501-sunrise-blvd',
      number: '7501',
      street: 'Sunrise Blvd',
      addressLine: '7501 Sunrise Blvd',
      addressSlug: '7501-sunrise-blvd',
      zip: '98011',
      lat: 47.760123,
      lon: -122.205456,
      units: 48,
      tractGeoid: '53033050200',
      src: 'National Address Database',
    })
  })

  test('the state may be in either case; a spelled-out word finds the short form; tract and units may be empty', async () => {
    const a = await findAddress('wa', 'bothell', '7501-sunrise-boulevard')
    assert.equal(a?.addressLine, '7501 Sunrise Blvd')
    const b = await findAddress('Wa', 'bothell', '12-14-hill-terrace')
    assert.equal(b?.tractGeoid, null)
    assert.equal(b?.units, 0)
    assert.equal(b?.number, '12-14')
    const c = await findAddress('WA', 'bothell', '7501a-cedar-ln')
    assert.equal(c?.number, '7501A')
    assert.equal(c?.addressSlug, '7501a-cedar-lane', 'the URL slug is the plain one')
    assert.equal(c?.key, '7501a-cedar-ln')
  })

  test('misses give null: unknown address, city or state, and a city of another state', async () => {
    assert.equal(await findAddress('WA', 'bothell', '1-nowhere-st'), null)
    assert.equal(await findAddress('WA', 'atlantis', '7501-sunrise-blvd'), null)
    assert.equal(await findAddress('WA', 'tacoma', '7501-sunrise-blvd'), null)
    assert.equal(await findAddress('OR', 'bothell', '7501-sunrise-blvd'), null)
    assert.equal(await findAddress('ZZ', 'bothell', '7501-sunrise-blvd'), null)
  })

  test('malformed arguments give null without any request', async () => {
    resetAddressStoreStats()
    const calls = [
      findAddress('', 'bothell', '7501-sunrise-blvd'),
      findAddress('WAS', 'bothell', '7501-sunrise-blvd'),
      findAddress('WA', '', '7501-sunrise-blvd'),
      findAddress('WA', 'Bothell', '7501-sunrise-blvd'),
      findAddress('WA', 'bothell', ''),
      findAddress('WA', 'bothell', '7501 sunrise blvd'),
      findAddress('WA', 'bothell', '../current'),
      findAddress('WA', 'constructor', '7501-sunrise-blvd'),
      findAddress(undefined as unknown as string, 'bothell', 'x'),
    ]
    for (const result of await Promise.all(calls.slice(0, 7))) assert.equal(result, null)
    assert.equal(await calls[7], null)
    assert.equal(await calls[8], null)
    assert.equal(addressStoreStats().requests <= 2, true, 'only the "constructor" case may read the pointer and manifest')
  })

  test('every stored row is found by its own slug (a sample of 150 per county)', async () => {
    for (const [fips, list] of fixture.rows) {
      for (let i = 0; i < list.length; i += Math.ceil(list.length / 150)) {
        const row = list[i]
        const slash = row.k.indexOf('/')
        const hit = await findAddress('WA', row.k.slice(0, slash), row.k.slice(slash + 1))
        assert.ok(hit, `${row.k} in ${fips}`)
        assert.equal(hit.key, row.k.slice(slash + 1))
        assert.equal(hit.countyFips, fips)
        assert.equal(hit.zip, row.zip)
        assert.equal(hit.lat, row.lat_e6 / 1e6)
      }
    }
  })

  test('reads one row group per county file; a warm lookup is one request', async () => {
    await warm()
    const hit = await findAddress('WA', 'bothell', '7501-sunrise-blvd')
    assert.ok(hit)
    // Bothell is in King (73%) and Snohomish (27%): both are read, one row group each.
    assert.equal(rowGroupReadCount(), 2)
    // The Snohomish file is small enough to have come with its footer: only King sends a request.
    assert.equal(addressStoreStats().requests, 1)
    assert.equal(standIn.stats().requests, 1)
    assert.ok(addressStoreStats().bytes < 40_000, `one row group, not the file: ${addressStoreStats().bytes} bytes`)
  })

  test('a city in two counties: the smaller one is read only when the address is not in the larger', async () => {
    await warm()
    // Mill Creek: King 98%, Snohomish 2%. An address in King reads King only.
    const king = await findAddress('WA', 'mill-creek', '9000-mill-rd')
    assert.equal(king?.countyFips, KING)
    assert.equal(rowGroupReadCount(), 1)

    resetRowGroupReads()
    // 4242 Alder Drive is in Snohomish: second round.
    const small = await findAddress('WA', 'mill-creek', '4242-alder-dr')
    assert.equal(small?.countyFips, SNOHOMISH)
    assert.equal(small?.county, 'Snohomish County')
    assert.equal(small?.tractGeoid, `${SNOHOMISH}050200`)
    assert.equal(rowGroupReadCount(), 2)

    resetRowGroupReads()
    // A miss reads one row group in each county file, once.
    assert.equal(await findAddress('WA', 'mill-creek', '1-nowhere-st'), null)
    assert.ok(rowGroupReadCount() <= 2)
  })

  test('a cold lookup reads the pointer, the manifest, the footer and the row group', async () => {
    const hit = await findAddress('WA', 'bothell', '7501-sunrise-blvd')
    assert.ok(hit)
    const requests = addressStoreStats().requests
    // current.json, manifest, King footer (+ its second read if long), King row group, Snohomish footer (whole file).
    assert.ok(requests >= 5 && requests <= 6, `requests: ${requests}`)
    resetAddressStoreStats()
    await findAddress('WA', 'bothell', '7501-sunset-ave')
    assert.equal(addressStoreStats().requests, 1)
  })

  test('concurrent first reads share one request for the pointer, the manifest and a ZIP file', async () => {
    const infos = await Promise.all([1, 2, 3, 4, 5].map(() => getCityInfo('WA', 'bothell')))
    for (const info of infos) assert.equal(info?.name, 'Bothell')
    assert.equal(addressStoreStats().requests, 2, 'current.json and one manifest')
    const zips = await Promise.all([1, 2, 3, 4, 5].map(() => lookupZip('98011')))
    for (const zip of zips) assert.equal(zip?.state, 'WA')
    assert.equal(addressStoreStats().requests, 3, 'one more request for the ZIP file')
  })
})

describe('suggestAddresses', () => {
  const bothell = { state: 'WA', citySlug: 'bothell' }

  test('number only: every address with that number, in key order', async () => {
    const hits = await suggestAddresses(bothell, '7501')
    assert.deepEqual(
      hits.map((hit) => hit.key),
      ['7501-sunrise-blvd', '7501-sunrise-way', '7501-sunset-ave'].filter((key) => hits.some((hit) => hit.key === key)),
    )
    assert.ok(hits.length >= 3)
    assert.ok(hits.every((hit) => hit.number === '7501' || hit.key.startsWith('7501-')))
    const keys = hits.map((hit) => hit.key)
    assert.deepEqual(keys, [...keys].sort())
    // 7501A is a different number: not offered for "7501".
    assert.ok(!keys.includes('7501a-cedar-ln'))
  })

  test('an unfinished last word filters: "7501 sunr"', async () => {
    const hits = await suggestAddresses(bothell, '7501 sunr')
    assert.deepEqual(hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd', '7501 Sunrise Way'])
  })

  test('an unfinished last word may be a long form of a short key word: "7501 Sunrise Boul"', async () => {
    const hits = await suggestAddresses(bothell, '7501 Sunrise Boul')
    // The file holds "Blvd"; the plain slug of the row is "sunrise-blvd", which does not continue "boul".
    assert.deepEqual(hits, [])
    const spelled = await suggestAddresses(bothell, '7501 Sunrise Boulevard')
    assert.deepEqual(spelled.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
    const short = await suggestAddresses(bothell, '7501 Sunrise Bl')
    assert.deepEqual(short.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
  })

  test('a finished last word (trailing space) must match whole words', async () => {
    const finished = await suggestAddresses(bothell, '7501 sunrise ')
    assert.deepEqual(finished.map((hit) => hit.addressLine), ['7501 Sunrise Blvd', '7501 Sunrise Way'])
    const longer = await suggestAddresses(bothell, '7501 sun ')
    assert.deepEqual(longer, [], '"sun" is a finished word and no street is named that')
    const exact = await suggestAddresses(bothell, '7501 sunrise blvd ')
    assert.deepEqual(exact.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
    const spelled = await suggestAddresses(bothell, '7501 sunrise boulevard ')
    assert.deepEqual(spelled.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
  })

  test('limit cuts the list; the default is 8', async () => {
    assert.equal((await suggestAddresses(bothell, '7501', 2)).length, 2)
    const many = await suggestAddresses(bothell, '8000')
    assert.equal(many.length, 8)
    assert.equal((await suggestAddresses(bothell, '8000', 50)).length, 20)
    const keys = many.map((hit) => hit.key)
    assert.deepEqual(keys, [...keys].sort())
  })

  test('a street with a multi-word name and a unit-bearing number', async () => {
    const hits = await suggestAddresses(bothell, '7510 north m')
    assert.deepEqual(hits.map((hit) => hit.addressLine), ['7510 North Main Street'])
    const hyphen = await suggestAddresses(bothell, '12-14 hi')
    assert.deepEqual(hyphen.map((hit) => hit.addressLine), ['12-14 Hill Terrace'])
  })

  test('the place may be a ZIP: rows with that ZIP or none, from every city of the ZIP', async () => {
    const hits = await suggestAddresses({ zip: '98011' }, '7501 sun')
    assert.deepEqual(hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd', '7501 Sunrise Way', '7501 Sunset Ave'])
    // 7502 Sunrise Blvd has another ZIP: left out; 7501 Sunset Ave has none: kept.
    const other = await suggestAddresses({ zip: '98011' }, '7502 sun')
    assert.deepEqual(other, [])
    assert.deepEqual(
      (await suggestAddresses({ zip: '98199' }, '7502 sun')).map((hit) => hit.addressLine),
      [],
      'a ZIP the reference does not know has no city',
    )
    // 98012 has two cities: Bothell (the Snohomish rows have that ZIP) and Mill Creek.
    const two = await suggestAddresses({ zip: '98012' }, '4242 alder')
    assert.deepEqual(two.map((hit) => [hit.citySlug, hit.countyFips]), [['mill-creek', SNOHOMISH]])
    const merged = await suggestAddresses({ zip: '98012' }, '8001', 50)
    const keys = merged.map((hit) => `${hit.citySlug}/${hit.key}`)
    assert.deepEqual(keys, [...keys].sort())
    assert.deepEqual([...new Set(merged.map((hit) => hit.citySlug))], ['bothell', 'mill-creek'])
    assert.deepEqual(merged.map((hit) => hit.countyFips), [SNOHOMISH, SNOHOMISH, KING, KING, KING])
    assert.ok(merged.every((hit) => hit.zip === '98012' || hit.zip === ''))
    // The same number in Bothell's King file has ZIP 98011 and is not in this ZIP.
    assert.equal((await suggestAddresses({ zip: '98012' }, '8000', 50)).length, 0)
  })

  test('text that does not start with a number, and bad places, give []', async () => {
    assert.deepEqual(await suggestAddresses(bothell, ''), [])
    assert.deepEqual(await suggestAddresses(bothell, 'sunrise blvd'), [])
    assert.deepEqual(await suggestAddresses(bothell, 'sunrise 7501'), [])
    assert.deepEqual(await suggestAddresses({ state: 'WA', citySlug: 'atlantis' }, '7501'), [])
    assert.deepEqual(await suggestAddresses({ state: 'ZZ', citySlug: 'bothell' }, '7501'), [])
    assert.deepEqual(await suggestAddresses({ state: 'WA', citySlug: 'Bothell' }, '7501'), [])
    assert.deepEqual(await suggestAddresses({ zip: '1234' }, '7501'), [])
    assert.deepEqual(await suggestAddresses({ zip: '00000' }, '7501'), [])
    assert.deepEqual(await suggestAddresses(null as unknown as { zip: string }, '7501'), [])
  })

  test('reads at most 2 row groups per county file and one footer; warm, a keystroke costs one request', async () => {
    await suggestAddresses(bothell, '7501 s')
    resetAddressStoreStats()
    resetRowGroupReads()
    const hits = await suggestAddresses(bothell, '7501 sun')
    assert.ok(hits.length >= 2)
    // Two files (King and Snohomish); at most two row groups each.
    assert.ok(rowGroupReadCount() <= 4)
    assert.ok(addressStoreStats().requests <= 4)
  })
})

describe('searchAddresses', () => {
  test('street and ZIP: "7501 sunrise blvd 98011"', async () => {
    const found = await searchAddresses('7501 sunrise blvd 98011')
    assert.deepEqual(found.place, { state: 'WA', zip: '98011' })
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
  })

  test('street, comma, city, comma, state', async () => {
    const found = await searchAddresses('7501 Sunrise Blvd, Bothell, WA')
    assert.deepEqual(found.place, { state: 'WA', citySlug: 'bothell' })
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
  })

  test('street, city, state, ZIP without commas', async () => {
    const found = await searchAddresses('7501 sunrise blvd bothell wa 98011')
    assert.deepEqual(found.place, { state: 'WA', citySlug: 'bothell', zip: '98011' })
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
  })

  test('street, city (several words), state without commas; lower case', async () => {
    const found = await searchAddresses('9000 mill rd mill creek wa')
    assert.deepEqual(found.place, { state: 'WA', citySlug: 'mill-creek' })
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['9000 Mill Road'])
  })

  test('an exact match comes first, then the others in key order', async () => {
    const found = await searchAddresses('7501 sunrise bothell wa')
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd', '7501 Sunrise Way'])
    const exact = await searchAddresses('7501 sunrise way 98011')
    assert.equal(exact.hits[0].addressLine, '7501 Sunrise Way')
  })

  test('a long form is understood and limit applies', async () => {
    const found = await searchAddresses('7501 Sunrise Boulevard, Bothell, WA')
    assert.deepEqual(found.hits.map((hit) => hit.addressLine), ['7501 Sunrise Blvd'])
    const limited = await searchAddresses('8000 bothell wa', 3)
    assert.equal(limited.hits.length, 3)
    assert.deepEqual(limited.place, { state: 'WA', citySlug: 'bothell' })
  })

  test('the city is chosen in the state named: the same words in another state find nothing', async () => {
    const found = await searchAddresses('7501 sunrise blvd bothell or')
    assert.deepEqual(found, { place: null, hits: [] })
  })

  test('a place with no match in the files', async () => {
    assert.deepEqual(await searchAddresses('7501 sunrise blvd 00000'), { place: null, hits: [] })
    const none = await searchAddresses('1 nowhere st bothell wa')
    assert.deepEqual(none, { place: { state: 'WA', citySlug: 'bothell' }, hits: [] })
  })

  test('text with no place gives place null', async () => {
    resetAddressStoreStats()
    assert.deepEqual(await searchAddresses(''), { place: null, hits: [] })
    assert.deepEqual(await searchAddresses('7501 sunrise blvd'), { place: null, hits: [] })
    assert.deepEqual(await searchAddresses('sunrise blvd bothell wa'), { place: null, hits: [] })
    assert.deepEqual(await searchAddresses('98011'), { place: null, hits: [] })
    assert.equal(addressStoreStats().requests, 0)
  })
})

describe('getCityInfo and lookupZip', () => {
  test('getCityInfo: name, total and counties', async () => {
    const info = await getCityInfo('wa', 'bothell')
    assert.equal(info?.name, 'Bothell')
    assert.equal(info?.counties.length, 2)
    assert.deepEqual(info?.counties.map((county) => [county.fips, county.name]), [
      [KING, 'King County'],
      [SNOHOMISH, 'Snohomish County'],
    ])
    assert.equal(info?.addresses, info?.counties.reduce((sum, county) => sum + county.addresses, 0))
    assert.equal(info?.counties[0].addresses, rowsOf(KING).filter((row) => row.k.startsWith('bothell/')).length)
    assert.equal(await getCityInfo('WA', 'atlantis'), null)
    assert.equal(await getCityInfo('WA', 'Bothell'), null)
    assert.equal(await getCityInfo('ZZ', 'bothell'), null)
  })

  test('lookupZip: state, county and cities', async () => {
    assert.deepEqual(await lookupZip('98012'), {
      zip: '98012',
      state: 'WA',
      countyFips: KING,
      county: 'King County',
      cities: [
        { slug: 'bothell', name: 'Bothell' },
        { slug: 'mill-creek', name: 'Mill Creek' },
      ],
    })
    assert.equal((await lookupZip('97001'))?.state, 'OR')
  })

  test('lookupZip: the cities the files use for the ZIP follow the cities of the reference', async () => {
    assert.deepEqual((await lookupZip('98021'))?.cities, [
      { slug: 'bothell', name: 'Bothell' },
      { slug: 'mill-creek', name: 'Mill Creek' },
    ])
    // A state without address files (no cities in its manifest): the reference alone.
    assert.deepEqual((await lookupZip('97001'))?.cities, [{ slug: 'portland', name: 'Portland' }])
  })

  test('lookupZip: unknown and malformed ZIPs give null', async () => {
    assert.equal(await lookupZip('98999'), null)
    assert.equal(await lookupZip('55555'), null, 'no file for the area')
    resetAddressStoreStats()
    assert.equal(await lookupZip('9801'), null)
    assert.equal(await lookupZip('abcde'), null)
    assert.equal(await lookupZip(''), null)
    assert.equal(await lookupZip(98011 as unknown as string), null)
    assert.equal(addressStoreStats().requests, 0)
  })

  test('addressKey is re-exported', () => {
    assert.equal(addressKey('7501-sunrise-boulevard'), '7501-sunrise-blvd')
  })
})

describe('store off, empty and missing', () => {
  test('the store is off when no endpoint is set: null and [] and no request', async () => {
    delete process.env.R2_ENDPOINT
    delete process.env.R2_ACCOUNT_ID
    resetAddressStore()
    assert.equal(addressStoreConfigured(), false)
    assert.equal(await findAddress('WA', 'bothell', '7501-sunrise-blvd'), null)
    assert.deepEqual(await suggestAddresses({ state: 'WA', citySlug: 'bothell' }, '7501'), [])
    assert.deepEqual(await suggestAddresses({ zip: '98011' }, '7501'), [])
    assert.deepEqual(await searchAddresses('7501 sunrise blvd 98011'), { place: null, hits: [] })
    assert.equal(await getCityInfo('WA', 'bothell'), null)
    assert.equal(await lookupZip('98011'), null)
    assert.equal(addressStoreStats().requests, 0)
    assert.equal(standIn.stats().requests, 0)
  })

  test('configured when an endpoint or an account id is set', () => {
    assert.equal(addressStoreConfigured(), true)
    delete process.env.R2_ENDPOINT
    process.env.R2_ACCOUNT_ID = 'abc'
    resetAddressStore()
    assert.equal(addressStoreConfigured(), true)
    delete process.env.R2_ACCOUNT_ID
    resetAddressStore()
    assert.equal(addressStoreConfigured(), false)
  })

  test('a state with a manifest and no address (empty) gives null and []', async () => {
    assert.equal(await findAddress('OR', 'portland', '1-main-st'), null)
    assert.deepEqual(await suggestAddresses({ state: 'OR', citySlug: 'portland' }, '1'), [])
    assert.equal(await getCityInfo('OR', 'portland'), null)
    assert.deepEqual(await searchAddresses('1 main st portland or'), { place: null, hits: [] })
  })

  test('a state with no manifest gives null and [], and the 404 is cached', async () => {
    assert.equal(await findAddress('NV', 'reno', '1-main-st'), null)
    const after = addressStoreStats().requests
    assert.equal(after, 2, 'current.json and the manifest that is not there')
    assert.deepEqual(await suggestAddresses({ state: 'NV', citySlug: 'reno' }, '1 main'), [])
    assert.equal(await getCityInfo('NV', 'reno'), null)
    assert.equal(await findAddress('NV', 'reno', '2-main-st'), null)
    assert.equal(addressStoreStats().requests, after)
  })

  test('a release of null (no address files) gives null and []', async () => {
    await withReleaseFile({ acs: null, addresses: null, buildings: null, places: null }, async () => {
      assert.equal(await findAddress('WA', 'bothell', '7501-sunrise-blvd'), null)
      assert.deepEqual(await suggestAddresses({ zip: '98011' }, '7501'), [])
      assert.equal(await lookupZip('98011'), null)
      assert.equal(addressStoreStats().requests, 1)
    })
  })

  test('no current.json at all means no release', async () => {
    await withReleaseFile(null, async () => {
      assert.equal(await findAddress('WA', 'bothell', '7501-sunrise-blvd'), null)
    })
  })
})

async function withReleaseFile(content: unknown, run: () => Promise<void>): Promise<void> {
  const path = join(fixture.root, 'current.json')
  const original = { acs: null, addresses: RELEASE, buildings: null, places: null }
  try {
    if (content === null) await rm(path)
    else await writeJson(path, content)
    resetAddressStore()
    resetAddressStoreStats()
    await run()
  } finally {
    await writeJson(path, original)
  }
}

describe('the release pointer', () => {
  test('is cached for 10 minutes, then read again', async () => {
    let now = 1_000_000
    setStoreClock(() => now)
    assert.equal(await currentRelease(), RELEASE)
    assert.equal(addressStoreStats().requests, 1)
    now += POINTER_TTL_MS - 1000
    assert.equal(await currentRelease(), RELEASE)
    assert.equal(addressStoreStats().requests, 1, 'still cached')
    now += 2000
    assert.equal(await currentRelease(), RELEASE)
    assert.equal(addressStoreStats().requests, 2, 'read again after 10 minutes')
  })

  test('a new release takes effect after the re-read; the old caches are dropped', async () => {
    let now = 5_000_000
    setStoreClock(() => now)
    assert.ok(await findAddress('WA', 'bothell', '7501-sunrise-blvd'))
    try {
      await writeJson(join(fixture.root, 'current.json'), { acs: null, addresses: '2031-01-01.0', buildings: null, places: null })
      assert.ok(await findAddress('WA', 'bothell', '7501-sunrise-blvd'), 'the old value is still used')
      now += POINTER_TTL_MS + 1
      assert.equal(await findAddress('WA', 'bothell', '7501-sunrise-blvd'), null, 'the new release has no files')
      assert.equal(await currentRelease(), '2031-01-01.0')
    } finally {
      await writeJson(join(fixture.root, 'current.json'), { acs: null, addresses: RELEASE, buildings: null, places: null })
    }
  })

  test('while a re-read fails the last good value is used, and the next try waits', async () => {
    let now = 9_000_000
    setStoreClock(() => now)
    const own = await startStandIn({ root: fixture.root, port: 0 })
    process.env.R2_ENDPOINT = own.url
    resetAddressStore()
    setStoreClock(() => now)
    resetAddressStoreStats()
    assert.equal(await currentRelease(), RELEASE)
    await own.close()
    now += POINTER_TTL_MS + 1
    assert.equal(await currentRelease(), RELEASE, 'the re-read failed: the last good value')
    const after = addressStoreStats().requests
    now += POINTER_RETRY_MS - 1000
    assert.equal(await currentRelease(), RELEASE)
    assert.equal(addressStoreStats().requests, after, 'no new try before the retry time')
    now += 2000
    assert.equal(await currentRelease(), RELEASE)
    assert.ok(addressStoreStats().requests > after, 'tries again after the retry time')
  })

  test('with no good value yet, a failed read throws AddressStoreError', async () => {
    const own = await startStandIn({ root: fixture.root, port: 0 })
    process.env.R2_ENDPOINT = own.url
    resetAddressStore()
    await own.close()
    await assert.rejects(() => currentRelease(), AddressStoreError)
    await assert.rejects(() => findAddress('WA', 'bothell', '7501-sunrise-blvd'), AddressStoreError)
  })
})

describe('failures', () => {
  async function stoppedServer(): Promise<string> {
    const own = await startStandIn({ root: fixture.root, port: 0 })
    const url = own.url
    await own.close()
    return url
  }

  test('a server that is down gives AddressStoreError without the URL in the message', async () => {
    const url = await stoppedServer()
    process.env.R2_ENDPOINT = url
    process.env.R2_ACCESS_KEY_ID = 'AKIATESTTESTTEST'
    process.env.R2_SECRET_ACCESS_KEY = 'secret-value-that-must-not-leak'
    resetAddressStore()
    const calls: [string, () => Promise<unknown>][] = [
      ['findAddress', () => findAddress('WA', 'bothell', '7501-sunrise-blvd')],
      ['suggestAddresses', () => suggestAddresses({ state: 'WA', citySlug: 'bothell' }, '7501')],
      ['suggestAddresses zip', () => suggestAddresses({ zip: '98011' }, '7501')],
      ['searchAddresses', () => searchAddresses('7501 sunrise blvd 98011')],
      ['getCityInfo', () => getCityInfo('WA', 'bothell')],
      ['lookupZip', () => lookupZip('98011')],
    ]
    for (const [name, call] of calls) {
      await assert.rejects(call, (error: unknown) => {
        assert.ok(error instanceof AddressStoreError, name)
        assert.equal(error.name, 'AddressStoreError')
        assert.doesNotMatch(error.message, /127\.0\.0\.1|http|secret|AKIA|\d{4,}/, name)
        assert.equal('cause' in error, false, 'no raw error is attached')
        return true
      })
    }
    delete process.env.R2_ACCESS_KEY_ID
    delete process.env.R2_SECRET_ACCESS_KEY
  })

  test('a failure is not cached: when the server is back the lookup works', async () => {
    const down = await startStandIn({ root: fixture.root, port: 0 })
    const url = down.url
    const port = down.port
    await down.close()
    process.env.R2_ENDPOINT = url
    resetAddressStore()
    await assert.rejects(() => findAddress('WA', 'bothell', '7501-sunrise-blvd'), AddressStoreError)
    const up = await startStandIn({ root: fixture.root, port })
    try {
      assert.ok(await findAddress('WA', 'bothell', '7501-sunrise-blvd'))
    } finally {
      await up.close()
    }
  })

  test('an answer other than "not found" is an error: a half-written key pair', async () => {
    process.env.R2_ACCESS_KEY_ID = 'AKIATESTTESTTEST'
    delete process.env.R2_SECRET_ACCESS_KEY
    resetAddressStore()
    assert.equal(addressStoreConfigured(), true)
    await assert.rejects(() => findAddress('WA', 'bothell', '7501-sunrise-blvd'), AddressStoreError)
    delete process.env.R2_ACCESS_KEY_ID
  })

  test('a signed store refuses a wrong key: AddressStoreError, not a miss', async () => {
    const signed = await startStandIn({ root: fixture.root, port: 0, accessKeyId: 'AKIAGOOD', secretAccessKey: 'good-secret' })
    try {
      process.env.R2_ENDPOINT = signed.url
      process.env.R2_ACCESS_KEY_ID = 'AKIAGOOD'
      process.env.R2_SECRET_ACCESS_KEY = 'good-secret'
      resetAddressStore()
      assert.ok(await findAddress('WA', 'bothell', '7501-sunrise-blvd'))
      process.env.R2_SECRET_ACCESS_KEY = 'wrong-secret'
      resetAddressStore()
      await assert.rejects(
        () => findAddress('WA', 'bothell', '7501-sunrise-blvd'),
        (error: unknown) => error instanceof AddressStoreError && /403|error/.test(error.message) && !/wrong-secret|good-secret/.test(error.message),
      )
    } finally {
      delete process.env.R2_ACCESS_KEY_ID
      delete process.env.R2_SECRET_ACCESS_KEY
      await signed.close()
    }
  })

  test('the time limit: work that takes too long becomes AddressStoreError', async () => {
    await assert.rejects(
      () => withLimit(() => new Promise<never>(() => {}), 40),
      (error: unknown) => error instanceof AddressStoreError && /in time/.test(error.message),
    )
    assert.equal(await withLimit(async () => 7, 40), 7)
    await assert.rejects(
      () => withLimit(async () => { throw new TypeError('fetch failed http://127.0.0.1:1/secret?X-Amz=1') }, 40),
      (error: unknown) => error instanceof AddressStoreError && !/127|http|secret/.test(error.message),
    )
  })

  test('a slow server hits the 5 second limit', { timeout: 15_000 }, async () => {
    const slow = await startStandIn({ root: fixture.root, port: 0 })
    process.env.R2_ENDPOINT = slow.url
    resetAddressStore()
    // Warm the pointer and the manifest through the stand-in, then make the footer read hang.
    await getCityInfo('WA', 'bothell')
    const { createServer } = await import('node:http')
    const hang = createServer(() => {})
    await new Promise<void>((resolve) => hang.listen(0, '127.0.0.1', resolve))
    const address = hang.address() as { port: number }
    process.env.R2_ENDPOINT = `http://127.0.0.1:${address.port}`
    resetAddressStore()
    const started = Date.now()
    await assert.rejects(() => findAddress('WA', 'bothell', '7501-sunrise-blvd'), AddressStoreError)
    const took = Date.now() - started
    assert.ok(took >= 4500 && took < 6500, `took ${took} ms`)
    hang.closeAllConnections()
    await new Promise((resolve) => hang.close(resolve))
    await slow.close()
  })
})

describe('footer cache', () => {
  test('keeps at most 600 footers, least recently used out; a missing file is not remembered', async () => {
    const source = join(fixture.root, 'addresses', `v=${RELEASE}`, 'state=WA', `county=${SNOHOMISH}`, 'part-0.parquet')
    const dirs: string[] = []
    const keyOf = (n: number) => `addresses/v=${RELEASE}/state=WA/county=9${String(n).padStart(4, '0')}/part-0.parquet`
    try {
      for (let n = 0; n <= MAX_CACHED_FOOTERS; n++) {
        const dir = join(fixture.root, 'addresses', `v=${RELEASE}`, 'state=WA', `county=9${String(n).padStart(4, '0')}`)
        dirs.push(dir)
        await mkdir(dir, { recursive: true })
        await copyFile(source, join(dir, 'part-0.parquet'))
      }
      resetAddressStoreStats()
      for (let n = 0; n <= MAX_CACHED_FOOTERS; n++) assert.ok(await openFile(keyOf(n)))
      assert.equal(addressStoreStats().requests, MAX_CACHED_FOOTERS + 1)
      // The newest is cached; the oldest was dropped.
      await openFile(keyOf(MAX_CACHED_FOOTERS))
      assert.equal(addressStoreStats().requests, MAX_CACHED_FOOTERS + 1)
      await openFile(keyOf(0))
      assert.equal(addressStoreStats().requests, MAX_CACHED_FOOTERS + 2)
      // Using a footer keeps it: 2 survives while the next ones come in.
      await openFile(keyOf(2))
      for (let n = 1; n <= 3; n++) await openFile(keyOf(n))
      const before = addressStoreStats().requests
      await openFile(keyOf(2))
      assert.equal(addressStoreStats().requests, before)
    } finally {
      for (const dir of dirs) await rm(dir, { recursive: true, force: true })
    }
    resetAddressStoreStats()
    assert.equal(await openFile(keyOf(99999)), null)
    assert.equal(await openFile(keyOf(99999)), null)
    assert.equal(addressStoreStats().requests, 2, 'not found is asked again')
  })
})
