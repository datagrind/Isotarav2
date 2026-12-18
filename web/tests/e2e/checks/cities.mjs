// cities: city pages, landing pages and the data-sources page for any US city (docs/listings/ADDRESSES.md
// 4.7 and 4.8). Every place is sampled from the local address files at run time and confirmed through the
// reader; nothing is hard-coded except the made-up city and state of the 404 cases.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { insertListings } from '../data.mjs'
import { randomId } from '../harness.mjs'
import { canonicalLinks, locValues, metaValues, visibleText } from '../lib/html.mjs'
import { barePath, findAddress, pickAddress, requireStore, sampleRows } from '../lib/addresses.mjs'
import { getCityInfo } from '../../../lib/listings/addresses/index.ts'
import { fixtureRoot } from '../../addresses/support.ts'

const SEED = randomId(6)
const SAN_DIEGO = '06073'
// A county far from San Diego and Sacramento, for the city that gets a home and a listing.
const SECOND = '06085'

const robotsOf = (html) => metaValues(html, 'robots').join(', ')
const section = (html, id) => new RegExp(`<section[^>]*aria-labelledby="${id}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? null

/** Paths listed in one child sitemap, read fresh. */
async function listed(ctx, name) {
  const page = await ctx.fetchPage(`/sitemaps/${name}`)
  return { status: page.status, paths: new Set(locValues(page.html).map((loc) => new URL(loc).pathname)) }
}

/** Polls `read` until `done(value)` holds or `ms` have passed; returns the last value. */
async function until(read, done, ms = 15000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (done(value) || Date.now() > end) return value
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** A real address of the county whose city has no home row and is not in `exclude`; the reader's hit. */
async function pickCityWithoutHomes(ctx, fips, exclude = []) {
  requireStore()
  const seen = new Set(exclude)
  for (const row of await sampleRows(fips, { n: 300, seed: SEED, needTract: false })) {
    if (seen.has(row.citySlug)) continue
    seen.add(row.citySlug)
    const hit = await findAddress('CA', row.citySlug, row.addressSlug)
    if (!hit || hit.addressSlug !== row.addressSlug || !hit.zip) continue
    const homes = await ctx.db.from('properties').select('id', { count: 'exact', head: true }).eq('state', 'CA').eq('city_slug', hit.citySlug)
    if (homes.error || (homes.count ?? 0) > 0) continue
    return hit
  }
  throw new Error(`No city without a home row found in county ${fips}`)
}

export default {
  name: 'cities',
  phase: 'A',
  proves:
    'a city of the address files with no home has a noindex city page with its address count and a find-by-address form, in no sitemap; a city with an indexable home is indexable, lists its rental, and its city and landing pages are in the sitemaps (an empty landing page is noindex and unlisted); unknown cities are 404; /data-sources shows the release and the National Address Database row, is indexable and listed; a bare page links to it',
  async run(ctx, t) {
    // 1. A city that only the address files know.
    await t.step('a city with no home row', async () => {
      const hit = await pickCityWithoutHomes(ctx, SAN_DIEGO)
      const info = await getCityInfo('CA', hit.citySlug)
      const base = `/ca/${hit.citySlug}`
      t.note(`city 1: ${hit.city}, CA (${base}), ${info?.addresses} addresses in the files`)
      const page = await ctx.fetchPage(base)
      const text = visibleText(page.html)
      t.check(`${base} answers 200 without JavaScript`, page.status === 200, `got ${page.status}`)
      t.check('the h1 names the city', text.includes(`Homes in ${info.name}, CA`), text.slice(0, 160))
      t.check(`the Addresses card shows ${info.addresses.toLocaleString('en-US')}`, text.includes('Addresses') && text.includes(info.addresses.toLocaleString('en-US')) && text.includes('From open address data'), text.slice(0, 300))
      t.check('the Addresses card links to /data-sources', page.html.includes('href="/data-sources"'))
      t.check('there is no Homes on record card and no All homes section', !text.includes('Homes on record') && !text.includes('All homes') && !text.includes('No homes on record yet'))
      t.check('the Find a home by its address section is there', text.includes('Find a home by its address') && text.includes(`Every address in ${info.name} has a page. Enter a street address to open it.`))
      const form = /<form\b[^>]*action="\/search"[^>]*>([\s\S]*?)<\/form>/.exec(page.html)
      t.check('a GET form to /search is on the page', Boolean(form) && /method="get"/i.test(form?.[0] ?? ''), form?.[0]?.slice(0, 120))
      t.check('the form has the hidden city field', new RegExp(`<input[^>]*type="hidden"[^>]*name="city"[^>]*value="${info.name}, CA"|<input[^>]*name="city"[^>]*type="hidden"[^>]*value="${info.name}, CA"`).test(form?.[1] ?? ''), form?.[1]?.slice(0, 200))
      t.check('the form has a labelled required street address field named q', /<label[^>]*for="([^"]+)"[^>]*>Street address<\/label>/.test(form?.[1] ?? '') && /<input[^>]*name="q"[^>]*/.test(form?.[1] ?? '') && /<input[^>]*name="q"[^>]*required|<input[^>]*required[^>]*name="q"/.test(form?.[1] ?? ''), form?.[1]?.slice(0, 300))
      t.check('the page carries noindex', /noindex/.test(robotsOf(page.html)), robotsOf(page.html))
      t.check('the canonical link is its own URL', JSON.stringify(canonicalLinks(page.html)) === JSON.stringify([`${ctx.siteUrl}${base}`]), JSON.stringify(canonicalLinks(page.html)))
      t.check('the page lists no home and links to no bare page', !new RegExp(`href="${base}/[^"/]+"`).test(page.html.replace(new RegExp(`href="${base}/(rentals|homes-for-sale)[^"]*"`, 'g'), '')), 'a link to an address page')
      t.check('the city page is not in static.xml', !(await listed(ctx, 'static.xml')).paths.has(base))
    })

    // 2. A city with an indexable home and a rental.
    await t.step('a city with an indexable home', async () => {
      const taken = []
      const hit = await pickCityWithoutHomes(ctx, SECOND, taken)
      const base = `/ca/${hit.citySlug}`
      const user = await ctx.newUser('cities')
      const title = `City check rental ${randomId(5)}` // a card shows the street, not the title
      t.note(`city 2: ${hit.city}, CA (${base}); overture home ${hit.addressLine}`)
      const home = await ctx.db.from('properties').insert({ source: 'overture', created_by: user.id, state: 'CA', city: hit.city, zip: hit.zip, address_line: hit.addressLine }).select('id,city_slug').single()
      t.check('an overture home was inserted', !home.error && home.data?.city_slug === hit.citySlug, JSON.stringify(home.error ?? home.data))
      if (home.error) return
      ctx.onCleanup(async () => {
        await ctx.db.from('properties').delete().eq('id', home.data.id)
      })
      await insertListings(ctx, [{ property_id: home.data.id, posted_by: user.id, kind: 'rent', title, beds: 2, baths: 1 }])

      // The rows went in behind the app's back, so the cached sitemaps and landing pages do not know them.
      // The owner renews the listing in the account, which is the action that refreshes them (revalidateHome).
      const { page: browser } = await ctx.launch()
      await ctx.signIn(browser, user.email, user.password, '/account/listings')
      await browser.waitForURL(`${ctx.base}/account/listings`)
      await browser.locator('li.ls-listing-row', { hasText: hit.addressLine }).getByRole('button', { name: 'Renew' }).click()
      await browser.getByText('Renewed. Your listing').waitFor()

      const city = await ctx.fetchPage(base)
      const text = visibleText(city.html)
      t.check(`${base} answers 200`, city.status === 200, `got ${city.status}`)
      t.check('the city page has no noindex', !/noindex/.test(robotsOf(city.html)), robotsOf(city.html))
      const rentals = section(city.html, 'ls-newest-rent') ?? ''
      t.check('the rental is listed under Newest rentals', visibleText(rentals).includes('Newest rentals') && visibleText(rentals).includes(hit.addressLine), visibleText(rentals).slice(0, 200))
      t.check('the city page shows the address count and no Homes on record card', text.includes('From open address data') && !text.includes('Homes on record'))
      const staticMap = await until(() => listed(ctx, 'static.xml'), (map) => map.paths.has(base))
      t.check('the city page URL is in static.xml', staticMap.paths.has(base), `static.xml status ${staticMap.status}`)

      const landing = await ctx.fetchPage(`${base}/rentals`)
      t.check(`${base}/rentals answers 200`, landing.status === 200, `got ${landing.status}`)
      t.check('the rentals page shows the rental and has no noindex', visibleText(landing.html).includes(hit.addressLine) && !/noindex/.test(robotsOf(landing.html)), robotsOf(landing.html))
      const landingMap = await until(() => listed(ctx, 'landing.xml'), (map) => map.paths.has(`${base}/rentals`))
      t.check(`${base}/rentals is in landing.xml`, landingMap.paths.has(`${base}/rentals`), `landing.xml status ${landingMap.status}`)

      const sale = await ctx.fetchPage(`${base}/homes-for-sale`)
      t.check(`${base}/homes-for-sale answers 200`, sale.status === 200, `got ${sale.status}`)
      t.check('the homes-for-sale page has noindex (no listing)', /noindex/.test(robotsOf(sale.html)), robotsOf(sale.html))
      t.check('the homes-for-sale page is not in landing.xml', !landingMap.paths.has(`${base}/homes-for-sale`))
    })

    // 3. Unknown places.
    await t.step('unknown places', async () => {
      for (const unknown of ['/ca/no-such-city-zz', '/zz/anywhere', '/CA/san-diego', '/ca/San-Diego']) {
        const page = await ctx.fetchPage(unknown)
        t.check(`${unknown} answers 404`, page.status === 404, `got ${page.status}`)
      }
      const landing = await ctx.fetchPage('/ca/no-such-city-zz/rentals')
      t.check('/ca/no-such-city-zz/rentals answers 404', landing.status === 404, `got ${landing.status}`)
    })

    // 4. The data-sources page.
    await t.step('the data-sources page', async () => {
      const release = JSON.parse(readFileSync(path.join(fixtureRoot(), 'current.json'), 'utf8')).addresses
      const page = await ctx.fetchPage('/data-sources')
      const text = visibleText(page.html)
      t.check('/data-sources answers 200 without JavaScript', page.status === 200, `got ${page.status}`)
      t.check(`the page shows the release ${release}`, text.includes(`release ${release}`), text.slice(0, 300))
      t.check('the table has the row National Address Database', />National Address Database<\/th>/.test(page.html), 'no row')
      t.check('licence tags are written out (US public domain)', text.includes('US public domain') && !text.includes('LicenseRef-'), text.slice(0, 200))
      t.check('the Overture Maps attribution link is there', page.html.includes('href="https://docs.overturemaps.org/attribution/"'))
      t.check('the page has no noindex', !/noindex/.test(robotsOf(page.html)), robotsOf(page.html))
      t.check('the canonical link is its own URL', JSON.stringify(canonicalLinks(page.html)) === JSON.stringify([`${ctx.siteUrl}/data-sources`]), JSON.stringify(canonicalLinks(page.html)))
      t.check('/data-sources is in static.xml', (await listed(ctx, 'static.xml')).paths.has('/data-sources'))
    })

    // 5. A bare page links to it.
    await t.step('a bare page', async () => {
      const hit = await pickAddress(ctx, SAN_DIEGO, { citySlug: 'san-diego', seed: SEED })
      const page = await ctx.fetchPage(barePath(hit))
      t.check(`${barePath(hit)} answers 200`, page.status === 200, `got ${page.status}`)
      t.check('the bare page links to /data-sources', /<a[^>]*href="\/data-sources"[^>]*>Data sources<\/a>/.test(page.html))
    })
  },
}
