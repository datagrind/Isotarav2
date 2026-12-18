// Addresses anywhere in the US (docs/listings/ADDRESSES.md 4.6, 4.7 and 6.4): bare pages, the redirect
// from another spelling, posting and claiming outside Citrus Heights, and addresses the files do not
// have. Every real address is sampled from the local address files at run time and confirmed through
// the reader; nothing is hard-coded except the made-up pieces (an invented house number, the ZIPs).
import { randomId } from '../harness.mjs'
import { canonicalLinks, jsonLdScripts, metaValues, visibleText } from '../lib/html.mjs'
import { barePath, findAddress, otherSpelling, pickAddress, referenceCities, requireStore, sampleRows, sitemapPaths, zipsFor } from '../lib/addresses.mjs'
import { lookupZip } from '../../../lib/listings/addresses/index.ts'

const SEED = randomId(6)
const SAN_DIEGO = '06073'
// Alameda County (06001): nearly every record of its dataset comes without a ZIP code.
const COUNTIES = { post: '06001', claim: '06085', absent: '06059', verified: '06013', noZip: '06001' }
// Counties where the address files often name another city than the ZIP reference does.
const FILE_CITY_COUNTIES = ['06071', '06059', '06111', '06065', '06037']

async function countProperties(ctx) {
  const { count, error } = await ctx.db.from('properties').select('id', { count: 'exact', head: true })
  if (error) throw new Error(error.message)
  return count
}

const robotsOf = (html) => metaValues(html, 'robots').join(', ')

/** Fills the rest of the post form (the address is already there) and posts. */
async function fillAndPost(page, { title, price = '2150' }) {
  await page.getByLabel(/Monthly rent|Asking price/).fill(price)
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('Description').fill('A listing made by the verification suite.')
  await page.getByRole('button', { name: 'Post listing' }).click()
}

const bare = {
  name: 'bare-page',
  phase: 'A',
  proves: 'an address that only the address file knows renders a server-side bare page: 200, the address, noindex, a canonical to itself, breadcrumb structured data only, tract statistics, the claim and list links, in no sitemap, and opening it writes no row',
  async run(ctx, t) {
    const hit = await pickAddress(ctx, SAN_DIEGO, { citySlug: 'san-diego', seed: SEED })
    const path = barePath(hit)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} (county ${hit.countyFips}, tract ${hit.tractGeoid}) -> ${path}`)
    const before = await countProperties(ctx)
    const page = await ctx.fetchPage(path)
    const text = visibleText(page.html)
    t.check('the bare page answers 200 without JavaScript', page.status === 200, `got ${page.status}`)
    t.check('the address line and San Diego are in the HTML', text.includes(hit.addressLine) && text.includes('San Diego'), text.slice(0, 200))
    t.check('the robots meta holds noindex', /noindex/.test(robotsOf(page.html)), robotsOf(page.html))
    t.check('the canonical link is its own URL', JSON.stringify(canonicalLinks(page.html)) === JSON.stringify([`${ctx.siteUrl}${path}`]), JSON.stringify(canonicalLinks(page.html)))
    const blocks = jsonLdScripts(page.html).flatMap((raw) => [JSON.parse(raw)].flat())
    t.check('the only structured data is a BreadcrumbList', jsonLdScripts(page.html).length === 1 && blocks.length === 1 && blocks[0]['@type'] === 'BreadcrumbList', JSON.stringify(blocks.map((block) => block['@type'])))
    t.check('the page shows the tract statistics and names the Census tract', text.includes('Neighborhood statistics') && text.includes('Census tract'), 'missing')
    t.check('the page offers the claim link', page.html.includes(`href="/claim/at/ca/${hit.citySlug}/${hit.addressSlug}"`))
    t.check('the page offers the list link', page.html.includes(`href="/account/listings/new?at=ca/${hit.citySlug}/${hit.addressSlug}"`))
    t.check('the page has no price, no listing and no sale history', !/Sale history|For rent|For sale/.test(text))
    t.check('the URL is in no sitemap file', !(await sitemapPaths(ctx)).has(path))
    t.check('opening the page created no row', (await countProperties(ctx)) === before)
  },
}

const redirect = {
  name: 'address-redirect',
  phase: 'A',
  proves: 'another spelling of an address in the file redirects with a 308 to its canonical URL',
  async run(ctx, t) {
    requireStore()
    let found
    for (const row of await sampleRows(SAN_DIEGO, { n: 600, seed: SEED, needTract: false })) {
      const hit = await findAddress('CA', row.citySlug, row.addressSlug)
      const other = hit && hit.addressSlug === row.addressSlug ? otherSpelling(hit) : null
      if (other) {
        found = { hit, other }
        break
      }
    }
    if (!found) throw new Error('no sampled address holds a word of the pair table')
    const { hit, other } = found
    const from = `/ca/${hit.citySlug}/${other}`
    t.note(`${from} -> ${barePath(hit)}`)
    const response = await ctx.fetchPage(from)
    const location = response.headers.get('location')
    t.check('the other spelling answers 308', response.status === 308, `got ${response.status}`)
    t.check('Location is the canonical URL', location !== null && new URL(location, ctx.base).pathname === barePath(hit), String(location))
    const canonical = await ctx.fetchPage(barePath(hit))
    t.check('the canonical URL answers 200', canonical.status === 200, `got ${canonical.status}`)
  },
}

const unknown = {
  name: 'address-unknown',
  phase: 'A',
  proves: 'an address in no file and in no row is a 404',
  async run(ctx, t) {
    const page = await ctx.fetchPage('/ca/san-diego/999999-no-such-street-zz')
    t.check('an unknown address answers 404', page.status === 404, `got ${page.status}`)
    const wrongState = await ctx.fetchPage('/CA/san-diego/999999-no-such-street-zz')
    t.check('an upper-case state answers 404', wrongState.status === 404, `got ${wrongState.status}`)
  },
}

const post = {
  name: 'post-anywhere',
  phase: 'A',
  proves: 'a new member posts at an address in another county: bare page, "List this home", the form is prefilled, one new overture home with county, tract and coordinates, then the page is indexable and in a sitemap',
  async run(ctx, t) {
    const hit = await pickAddress(ctx, COUNTIES.post, { seed: SEED })
    const path = barePath(hit)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} (county ${hit.countyFips}) -> ${path}`)
    const user = await ctx.newUser('post-anywhere')
    const title = `Listing at a sampled address ${randomId(5)}`
    const { page, problems } = await ctx.launch()
    const before = await countProperties(ctx)

    await t.step('open the bare page and follow List this home', async () => {
      await ctx.signIn(page, user.email, user.password, path)
      await page.waitForURL(`${ctx.base}${path}`)
      t.check('the bare page is noindex before anything is posted', /noindex/.test(robotsOf((await ctx.fetchPage(path)).html)))
      await page.getByRole('link', { name: 'List this home' }).click()
      await page.waitForURL(/\/account\/listings\/new\?at=/)
      t.check('the form is prefilled with the street address', (await page.getByLabel('Street address').inputValue()) === hit.addressLine, await page.getByLabel('Street address').inputValue())
      t.check('the form is prefilled with the ZIP code', (await page.getByLabel('ZIP code').inputValue()) === hit.zip, await page.getByLabel('ZIP code').inputValue())
      t.check('the form carries the place of the address', (await page.locator('input[name=state]').inputValue()) === hit.state && (await page.locator('input[name=city_slug]').inputValue()) === hit.citySlug)
    })

    await t.step('post', async () => {
      await fillAndPost(page, { title })
      await page.waitForURL(/\/account\/listings\/[0-9a-f-]{36}\/edit\?created=1/)
      t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
      const rows = await ctx.db.from('properties').select('*').eq('created_by', user.id)
      const row = rows.data?.[0]
      t.check('the home is an overture home created by the member', rows.data?.length === 1 && row.source === 'overture' && row.created_by === user.id, JSON.stringify(rows.data))
      t.check('it carries the county code and the tract', row?.county_fips === hit.countyFips && row?.tract_geoid === hit.tractGeoid, `${row?.county_fips} ${row?.tract_geoid}`)
      t.check('it carries the coordinates', typeof row?.lat === 'number' && typeof row?.lng === 'number', `${row?.lat} ${row?.lng}`)
      t.check('its slug is the bare page slug', row?.address_slug === hit.addressSlug && row?.city_slug === hit.citySlug, `${row?.city_slug}/${row?.address_slug}`)
      t.check('its county is the full name from the file', row?.county === hit.county, String(row?.county))
    })

    await t.step('the page and the sitemap', async () => {
      const home = await ctx.fetchPage(path)
      t.check('the page answers 200 and shows the listing', home.status === 200 && visibleText(home.html).includes(title), `status ${home.status}`)
      t.check('the page no longer carries noindex', !/noindex/.test(robotsOf(home.html)), robotsOf(home.html))
      t.check('the URL is in a sitemap file', (await sitemapPaths(ctx)).has(path))
      const redirected = await ctx.fetchPage(`/claim/at/ca/${hit.citySlug}/${hit.addressSlug}`)
      t.check('the claim-at page sends a visitor who is signed out to sign-in', [302, 303, 307].includes(redirected.status), `got ${redirected.status}`)
    })
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

const claim = {
  name: 'claim-anywhere',
  phase: 'A',
  proves: 'a new member claims an address in another county from its bare page: one new overture home and one pending claim; the page stays noindex and out of the sitemaps; the claim-at page then sends the member to /claim/{id}',
  async run(ctx, t) {
    const hit = await pickAddress(ctx, COUNTIES.claim, { seed: SEED })
    const path = barePath(hit)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} (county ${hit.countyFips}) -> ${path}`)
    const user = await ctx.newUser('claim-anywhere')
    const { page, context, problems } = await ctx.launch()
    const before = await countProperties(ctx)
    let propertyId

    await t.step('claim from the bare page', async () => {
      await ctx.signIn(page, user.email, user.password, path)
      await page.waitForURL(`${ctx.base}${path}`)
      await page.getByRole('link', { name: 'Claim this home' }).click()
      await page.waitForURL(`${ctx.base}/claim/at/ca/${hit.citySlug}/${hit.addressSlug}`)
      t.check('the claim-at page shows the address and the claim button', (await page.locator('h1').innerText()).includes(hit.addressLine) && (await page.getByRole('button', { name: 'Yes, claim this home' }).count()) === 1)
      t.check('the claim-at page asks for no ZIP (the record has one)', (await page.locator('input[name=zip]').count()) === 0)
      t.check('the claim-at page is not indexable', /noindex/.test(await page.locator('meta[name=robots]').getAttribute('content')))
      await page.getByRole('button', { name: 'Yes, claim this home' }).click()
      await page.waitForURL(/\/account\/homes\/[0-9a-f-]{36}/)
      propertyId = page.url().match(/homes\/([0-9a-f-]{36})/)[1]
    })

    await t.step('rows', async () => {
      t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
      const home = await ctx.db.from('properties').select('*').eq('id', propertyId).single()
      t.check('the home is an overture home created by the member', home.data?.source === 'overture' && home.data?.created_by === user.id && home.data?.address_slug === hit.addressSlug, JSON.stringify(home.data))
      const claims = await ctx.db.from('owner_claims').select('*').eq('property_id', propertyId)
      t.check('one claim, pending, by the member', claims.data?.length === 1 && claims.data[0].status === 'pending' && claims.data[0].user_id === user.id, JSON.stringify(claims.data))
    })

    await t.step('the page and the sitemap', async () => {
      const home = await ctx.fetchPage(path)
      t.check('the page answers 200', home.status === 200, `got ${home.status}`)
      t.check('the page still carries noindex while the claim is pending', /noindex/.test(robotsOf(home.html)), robotsOf(home.html))
      t.check('the URL is in no sitemap file', !(await sitemapPaths(ctx)).has(path))
      const again = await context.request.get(`${ctx.base}/claim/at/ca/${hit.citySlug}/${hit.addressSlug}`, { maxRedirects: 0 })
      const location = again.headers().location ?? ''
      t.check('the claim-at page now redirects to /claim/{id}', [302, 303, 307].includes(again.status()) && new URL(location, ctx.base).pathname === `/claim/${propertyId}`, `${again.status()} ${location}`)
    })
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

const postTyped = {
  name: 'post-typed-file-city',
  phase: 'A',
  proves: 'an address typed into the plain post form, with a ZIP whose reference names another city than the address file does, still becomes the one overture home of the file address (not a second, hand-typed home under the reference city)',
  async run(ctx, t) {
    requireStore()
    let hit
    for (const fips of FILE_CITY_COUNTIES) {
      for (const row of await sampleRows(fips, { n: 4000, seed: SEED })) {
        const reference = referenceCities(row.zip)
        if (reference.length === 0 || reference.includes(row.citySlug)) continue
        const found = await findAddress('CA', row.citySlug, row.addressSlug)
        if (!found || found.addressSlug !== row.addressSlug || found.zip !== row.zip) continue
        // The same address must not also exist in a city of the reference: the check is about the file city.
        const twins = await Promise.all(reference.map((city) => findAddress('CA', city, row.addressSlug)))
        if (twins.some((twin) => twin !== null)) continue
        const info = await lookupZip(row.zip)
        if (!info?.cities.some((city) => city.slug === row.citySlug)) continue
        const existing = await ctx.db.from('properties').select('id').eq('state', 'CA').eq('address_key', found.key).limit(1)
        if (existing.error || existing.data.length > 0) continue
        hit = found
        break
      }
      if (hit) break
    }
    if (!hit) throw new Error('no sampled address sits in a city that its ZIP reference does not list')
    const reference = referenceCities(hit.zip)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} (county ${hit.countyFips}); the ZIP reference lists ${reference.join(', ')}`)

    const user = await ctx.newUser('post-typed')
    const { page, problems } = await ctx.launch()
    const before = await countProperties(ctx)
    await ctx.signIn(page, user.email, user.password, '/account/listings/new')
    await page.waitForURL(`${ctx.base}/account/listings/new`)
    await page.getByLabel('ZIP code').fill(hit.zip)
    await page.getByLabel('Street address').fill(hit.addressLine)
    await fillAndPost(page, { title: `Typed address ${randomId(5)}` })
    await page.waitForURL(/edit\?created=1/)
    t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
    const rows = await ctx.db.from('properties').select('*').eq('created_by', user.id)
    const row = rows.data?.[0]
    t.check('the home is the overture home of the file address', rows.data?.length === 1 && row.source === 'overture' && row.address_slug === hit.addressSlug, JSON.stringify(rows.data))
    t.check('it sits in the city of the address file, not in a city of the ZIP reference', row?.city_slug === hit.citySlug && !reference.includes(row?.city_slug), String(row?.city_slug))
    t.check('it carries the tract and the coordinates of the file', row?.tract_geoid === hit.tractGeoid && typeof row?.lat === 'number')
    const home = await ctx.fetchPage(barePath(hit))
    t.check('the page of the file address shows the listing and is indexable', home.status === 200 && !/noindex/.test(robotsOf(home.html)), `status ${home.status}, robots "${robotsOf(home.html)}"`)
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

const claimNoZip = {
  name: 'claim-no-zip',
  phase: 'A',
  proves: 'claiming an address whose record has no ZIP code: the bare page shows no ZIP, the claim page asks for one, a ZIP of another state is refused with no row, and a ZIP of that city creates one overture home that carries the typed ZIP',
  async run(ctx, t) {
    const hit = await pickAddress(ctx, COUNTIES.noZip, { seed: SEED, withoutZip: true })
    const path = barePath(hit)
    const zips = zipsFor(hit.state, hit.citySlug)
    if (!zips.inCity || !zips.otherState) throw new Error(`the ZIP reference has no ZIP for ${hit.citySlug}, or none of another state`)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state}, no ZIP (county ${hit.countyFips}) -> ${path}; ZIP of the city ${zips.inCity}, ZIP of another state ${zips.otherState}`)
    const user = await ctx.newUser('claim-no-zip')
    const { page, problems } = await ctx.launch()
    const before = await countProperties(ctx)

    await t.step('the bare page and the claim page', async () => {
      const bare = await ctx.fetchPage(path)
      t.check('the bare page answers 200 and shows no ZIP code row', bare.status === 200 && !visibleText(bare.html).includes('ZIP code'), `status ${bare.status}`)
      await ctx.signIn(page, user.email, user.password, path)
      await page.waitForURL(`${ctx.base}${path}`)
      await page.getByRole('link', { name: 'Claim this home' }).click()
      await page.waitForURL(`${ctx.base}/claim/at/ca/${hit.citySlug}/${hit.addressSlug}`)
      t.check('the claim page asks for the ZIP code', (await page.getByLabel('ZIP code').count()) === 1)
    })

    await t.step('a ZIP code of another state is refused', async () => {
      await page.getByLabel('ZIP code').fill(zips.otherState)
      await page.getByRole('button', { name: 'Yes, claim this home' }).click()
      await page.locator('#claim-zip-error').waitFor()
      const message = await page.locator('#claim-zip-error').innerText()
      t.check('the form says the ZIP code is not in the state of the address', message.includes(`ZIP code ${zips.otherState} is not in ${hit.state}`), message)
      t.check('no row was created', (await countProperties(ctx)) === before)
    })

    await t.step('a ZIP code of the city', async () => {
      await page.getByLabel('ZIP code').fill(zips.inCity)
      await page.getByRole('button', { name: 'Yes, claim this home' }).click()
      await page.waitForURL(/\/account\/homes\/[0-9a-f-]{36}/)
      const propertyId = page.url().match(/homes\/([0-9a-f-]{36})/)[1]
      t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
      const home = await ctx.db.from('properties').select('*').eq('id', propertyId).single()
      t.check(
        'the home is an overture home at the file address, with the typed ZIP code',
        home.data?.source === 'overture' && home.data?.created_by === user.id && home.data?.address_slug === hit.addressSlug && home.data?.city_slug === hit.citySlug && home.data?.zip === zips.inCity,
        JSON.stringify(home.data),
      )
      t.check('it carries the county code, the tract and the coordinates of the file', home.data?.county_fips === hit.countyFips && home.data?.tract_geoid === hit.tractGeoid && typeof home.data?.lat === 'number')
      const claims = await ctx.db.from('owner_claims').select('*').eq('property_id', propertyId)
      t.check('one pending claim by the member', claims.data?.length === 1 && claims.data[0].status === 'pending' && claims.data[0].user_id === user.id, JSON.stringify(claims.data))
      const after = await ctx.fetchPage(path)
      t.check('the page now shows the ZIP code and stays noindex while the claim is pending', after.status === 200 && visibleText(after.html).includes(zips.inCity) && /noindex/.test(robotsOf(after.html)), `status ${after.status}`)
    })
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

const notInFiles = {
  name: 'address-not-in-files',
  phase: 'A',
  proves: 'an invented house number on a real street, an address in Honolulu (no address file for Hawaii) and an unknown ZIP: the first two create a user home placed by the ZIP reference, the third is refused with no row',
  async run(ctx, t) {
    requireStore()
    // (a) a real street, an invented number the reader confirms is absent
    const base = await pickAddress(ctx, COUNTIES.absent, { seed: SEED })
    const info = await lookupZip(base.zip)
    const cities = [...new Set([base.citySlug, ...(info?.cities.map((city) => city.slug) ?? [])])]
    let invented
    for (let offset = 1; offset <= 400 && !invented; offset += 1) {
      const line = `${Number(base.number) + offset} ${base.street}`
      const slug = line.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      const hits = await Promise.all(cities.map((city) => findAddress(base.state, city, slug)))
      if (hits.every((found) => found === null)) invented = line
    }
    if (!invented || !info) throw new Error('could not invent an absent house number')
    t.note(`street of ${base.addressLine}, ${base.city}; invented ${invented}, ZIP ${base.zip}`)

    const user = await ctx.newUser('not-in-files')
    const { page, problems } = await ctx.launch()
    await ctx.signIn(page, user.email, user.password, '/account/listings/new')
    await page.waitForURL(`${ctx.base}/account/listings/new`)

    await t.step('(a) an invented number on a real street', async () => {
      const before = await countProperties(ctx)
      await page.getByLabel('Street address').fill(invented)
      await page.getByLabel('ZIP code').fill(base.zip)
      await fillAndPost(page, { title: `Invented number ${randomId(5)}` })
      await page.waitForURL(/edit\?created=1/)
      t.check('one new home row', (await countProperties(ctx)) === before + 1)
      const row = (await ctx.db.from('properties').select('*').eq('created_by', user.id).eq('address_line', invented)).data?.[0]
      t.check('it is a user home with the city and state of the ZIP', row?.source === 'user' && row?.city === info.cities[0].name && row?.state === info.state, JSON.stringify(row))
      t.check('it has no coordinates and no tract', row?.lat === null && row?.tract_geoid === null)
    })

    await t.step('(b) an address in Honolulu', async () => {
      const before = await countProperties(ctx)
      const line = `${2000 + Math.floor(Math.random() * 7000)} Kalakaua Ave`
      t.note(`Honolulu: ${line}, 96815`)
      await page.goto(`${ctx.base}/account/listings/new`)
      await page.getByLabel('Street address').fill(line)
      await page.getByLabel('ZIP code').fill('96815')
      await fillAndPost(page, { title: `Honolulu listing ${randomId(5)}` })
      await page.waitForURL(/edit\?created=1/)
      t.check('one new home row', (await countProperties(ctx)) === before + 1)
      const row = (await ctx.db.from('properties').select('*').eq('created_by', user.id).eq('address_line', line)).data?.[0]
      t.check('it is a user home in Honolulu, HI, Honolulu County (15003)', row?.source === 'user' && row?.state === 'HI' && row?.city === 'Honolulu' && row?.county === 'Honolulu County' && row?.county_fips === '15003', JSON.stringify(row))
    })

    await t.step('(c) an unknown ZIP code', async () => {
      const before = await countProperties(ctx)
      await page.goto(`${ctx.base}/account/listings/new`)
      await page.getByLabel('Street address').fill('12 Nowhere Road')
      await page.getByLabel('ZIP code').fill('00000')
      await fillAndPost(page, { title: 'Unknown ZIP' })
      await page.locator('#lf-zip-error').waitFor()
      const message = await page.locator('#lf-zip-error').innerText()
      t.check('the form says we do not know the ZIP code', message.includes('We do not know the ZIP code 00000'), message)
      t.check('no row was created', (await countProperties(ctx)) === before)
    })
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

const claimNotInFiles = {
  name: 'claim-not-in-files',
  phase: 'A',
  proves: 'a home whose address is in no address file is claimed by typing it (/claim/new): the home is created from the ZIP reference, the claim is pending, the page is noindex and in no sitemap, a whole-address search finds it, the search page offers the form with the typed values, an address of the files typed there becomes the overture home, and a bad ZIP or a missing house number is refused with no row',
  async run(ctx, t) {
    requireStore()
    const line = `${2000 + Math.floor(Math.random() * 7000)} Kalakaua Ave`
    const fileHit = await pickAddress(ctx, SAN_DIEGO, { seed: `${SEED}-typed` })
    t.note(`Honolulu: ${line}, 96815; file address ${fileHit.addressLine}, ${fileHit.city}, ${fileHit.state} ${fileHit.zip} (county ${fileHit.countyFips})`)
    const user = await ctx.newUser('claim-new')
    const { page, problems } = await ctx.launch()
    const mine = async () => (await ctx.db.from('properties').select('*').eq('created_by', user.id)).data ?? []
    const homesSection = (html) => {
      const start = html.indexOf('id="ls-homes"')
      return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start))
    }
    const decoded = (text) => text.replaceAll('&amp;', '&')
    let home

    await t.step('1. signed out, the claim page goes to sign-in and back', async () => {
      const response = await ctx.fetchPage('/claim/new?zip=96815&address=1%20Test%20St')
      const location = response.headers.get('location') ?? ''
      const url = new URL(location, ctx.base)
      t.check('a redirect to /sign-in with the claim page as next', [302, 303, 307].includes(response.status) && url.pathname === '/sign-in' && url.searchParams.get('next') === '/claim/new?zip=96815&address=1+Test+St', `${response.status} ${location}`)
    })

    await t.step('2. an address in Honolulu is claimed by typing it', async () => {
      await ctx.signIn(page, user.email, user.password, '/claim/new')
      await page.waitForURL(`${ctx.base}/claim/new`)
      const labels = await page.locator('form label').allInnerTexts()
      t.check('the fields are ZIP code, Street address, Unit (optional), in this order', JSON.stringify(labels) === JSON.stringify(['ZIP code', 'Street address', 'Unit (optional)']), JSON.stringify(labels))
      const before = await countProperties(ctx)
      await page.getByLabel('ZIP code').fill('96815')
      await page.getByLabel('Street address').fill(line)
      await page.getByRole('button', { name: 'Claim this home' }).click()
      await page.waitForURL(/\/account\/homes\/[0-9a-f-]{36}/)
      const propertyId = page.url().match(/homes\/([0-9a-f-]{36})/)[1]
      t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
      home = (await mine()).find((row) => row.id === propertyId)
      t.check('it is a user home in Honolulu, HI, created by the member', home?.source === 'user' && home?.state === 'HI' && home?.city === 'Honolulu' && home?.created_by === user.id && home?.address_line === line, JSON.stringify(home))
      const claims = await ctx.db.from('owner_claims').select('*').eq('property_id', propertyId)
      t.check('one pending claim by the member', claims.data?.length === 1 && claims.data[0].status === 'pending' && claims.data[0].user_id === user.id, JSON.stringify(claims.data))
    })

    await t.step('3. the public page is noindex and in no sitemap', async () => {
      const path = `/hi/${home.city_slug}/${home.address_slug}`
      const response = await ctx.fetchPage(path)
      t.check('the page answers 200', response.status === 200, `got ${response.status}`)
      t.check('it carries noindex while the claim is pending', /noindex/.test(robotsOf(response.html)), robotsOf(response.html))
      t.check('the URL is in no sitemap file', !(await sitemapPaths(ctx)).has(path))
    })

    await t.step('4. a whole-address search finds the home without JavaScript', async () => {
      const path = `/hi/${home.city_slug}/${home.address_slug}`
      for (const q of [`${line} 96815`, `${line}, Honolulu, HI`, `${line.replace(/ Ave$/, ' Avenue')} 96815`]) {
        const response = await ctx.fetchPage(`/search?q=${encodeURIComponent(q)}`)
        const section = homesSection(response.html)
        t.check(`"${q}": the section "Homes matching this address" links to the home`, response.status === 200 && section.includes('Homes matching this address') && section.includes(`href="${path}"`), `status ${response.status}; section: ${visibleText(section).slice(0, 200)}`)
      }
    })

    await t.step('5 and 6. the search page offers the claim form, prefilled', async () => {
      const typed = '9999999 Zzzznotastreet Road'
      const url = `/search?city=96815&q=${encodeURIComponent(typed)}`
      const response = await ctx.fetchPage(url)
      const section = homesSection(response.html)
      const links = [...section.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]).filter((tag) => tag.includes('/claim/new'))
      const hrefs = links.map((tag) => decoded(/href="([^"]*)"/.exec(tag)?.[1] ?? ''))
      t.check('the section holds the link "Add its address and claim it" to the prefilled form', hrefs.length === 1 && hrefs[0] === '/claim/new?zip=96815&address=9999999+Zzzznotastreet+Road' && visibleText(section).includes('Add its address and claim it'), `${JSON.stringify(hrefs)} ${visibleText(section).slice(0, 200)}`)
      await page.goto(`${ctx.base}${url}`)
      await page.getByRole('link', { name: 'Add its address and claim it' }).click()
      await page.waitForURL(/\/claim\/new\?/)
      t.check('the form is prefilled with the ZIP and the address', (await page.getByLabel('ZIP code').inputValue()) === '96815' && (await page.getByLabel('Street address').inputValue()) === typed, page.url())
    })

    await t.step('7. an address of the files that has no row becomes the overture home', async () => {
      const before = await countProperties(ctx)
      await page.goto(`${ctx.base}/claim/new`)
      await page.getByLabel('ZIP code').fill(fileHit.zip)
      await page.getByLabel('Street address').fill(fileHit.addressLine)
      await page.getByRole('button', { name: 'Claim this home' }).click()
      await page.waitForURL(/\/account\/homes\/[0-9a-f-]{36}/)
      const propertyId = page.url().match(/homes\/([0-9a-f-]{36})/)[1]
      t.check('exactly one new home row', (await countProperties(ctx)) === before + 1)
      const row = (await mine()).find((candidate) => candidate.id === propertyId)
      t.check(
        'it is the overture home with the file\'s spelling, city and county',
        row?.source === 'overture' && row?.address_line === fileHit.addressLine && row?.city_slug === fileHit.citySlug && row?.city === fileHit.city && row?.county_fips === fileHit.countyFips && row?.county === fileHit.county && row?.zip === fileHit.zip,
        JSON.stringify(row),
      )
    })

    await t.step('8. an unknown ZIP code is refused', async () => {
      const before = await countProperties(ctx)
      await page.goto(`${ctx.base}/claim/new`)
      await page.getByLabel('ZIP code').fill('00000')
      await page.getByLabel('Street address').fill('12 Nowhere Road')
      await page.getByRole('button', { name: 'Claim this home' }).click()
      await page.locator('#cn-zip-error').waitFor()
      const message = await page.locator('#cn-zip-error').innerText()
      t.check('the ZIP field says we do not know the ZIP code 00000', message.includes('We do not know the ZIP code 00000'), message)
      t.check('the typed address is still in its field', (await page.getByLabel('Street address').inputValue()) === '12 Nowhere Road')
      t.check('no row was created', (await countProperties(ctx)) === before)
    })

    await t.step('9. an address without a house number is refused', async () => {
      const before = await countProperties(ctx)
      await page.goto(`${ctx.base}/claim/new`)
      await page.getByLabel('ZIP code').fill('96815')
      await page.getByLabel('Street address').fill('Maple Lane')
      await page.getByRole('button', { name: 'Claim this home' }).click()
      await page.locator('#cn-address_line-error').waitFor()
      const message = await page.locator('#cn-address_line-error').innerText()
      t.check('the street address field asks for the house number', message.includes('house number'), message)
      t.check('no row was created', (await countProperties(ctx)) === before)
    })

    t.check('10. no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

// Phase B: the local verifier is on, so the claim is verified at once.
const verified = {
  name: 'claim-anywhere-verified',
  phase: 'B',
  proves: 'claiming an address in another county with the local verifier on ends with a verified claim: the page is indexable and in a sitemap',
  async run(ctx, t) {
    const hit = await pickAddress(ctx, COUNTIES.verified, { seed: SEED })
    const path = barePath(hit)
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} (county ${hit.countyFips}) -> ${path}`)
    const user = await ctx.newUser('claim-verified')
    const { page, problems } = await ctx.launch()
    await ctx.signIn(page, user.email, user.password, path)
    await page.waitForURL(`${ctx.base}${path}`)
    t.check('the bare page is noindex before the claim', /noindex/.test(robotsOf((await ctx.fetchPage(path)).html)))
    await page.getByRole('link', { name: 'Claim this home' }).click()
    await page.getByRole('button', { name: 'Yes, claim this home' }).click()
    await page.waitForURL(/\/account\/homes\/[0-9a-f-]{36}/)
    const propertyId = page.url().match(/homes\/([0-9a-f-]{36})/)[1]
    const claims = await ctx.db.from('owner_claims').select('*').eq('property_id', propertyId)
    t.check('the claim is verified', claims.data?.length === 1 && claims.data[0].status === 'verified' && claims.data[0].user_id === user.id, JSON.stringify(claims.data))
    const home = await ctx.fetchPage(path)
    t.check('the page answers 200 with no noindex', home.status === 200 && !/noindex/.test(robotsOf(home.html)), `status ${home.status}, robots "${robotsOf(home.html)}"`)
    t.check('the URL is in a sitemap file', (await sitemapPaths(ctx)).has(path))
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}

export const addressChecks = [bare, redirect, unknown, post, postTyped, claim, claimNoZip, notInFiles, claimNotInFiles, verified]
