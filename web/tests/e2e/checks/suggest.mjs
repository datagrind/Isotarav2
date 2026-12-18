// suggest: the address suggestion endpoint and its limit, address results on /search (with and
// without JavaScript), and the suggestion box and ZIP lookup of the post form. Every real address
// is sampled from the local address files at run time and confirmed through the reader.
import { randomId } from '../harness.mjs'
import { visibleText } from '../lib/html.mjs'
import { barePath, findAddress, requireStore, sampleRows } from '../lib/addresses.mjs'
import { lookupZip, suggestAddresses } from '../../../lib/listings/addresses/index.ts'

const SEED = randomId(6)
const SAN_DIEGO = '06073'
const NOTE_UNKNOWN = 'We could not find that city or ZIP code. Enter a city with its state, for example San Diego, CA, or a 5-digit ZIP code.'

/** The address line without its last two characters: house number exact, last word as a beginning. */
const typedFor = (line) => line.slice(0, -2)

/** A San Diego address that has no row, has a ZIP, and that the reader returns for `typed` (at most 8 hits). */
async function pickSuggestable(ctx) {
  requireStore()
  for (const row of await sampleRows(SAN_DIEGO, { citySlug: 'san-diego', n: 300, seed: SEED })) {
    const hit = await findAddress('CA', row.citySlug, row.addressSlug)
    if (!hit || hit.addressSlug !== row.addressSlug || !hit.zip || hit.addressLine.length < 8) continue
    const existing = await ctx.db.from('properties').select('id').eq('state', 'CA').eq('city_slug', hit.citySlug).eq('address_key', hit.key).limit(1)
    if (existing.error || existing.data.length > 0) continue
    const suggested = await suggestAddresses({ zip: hit.zip }, typedFor(hit.addressLine), 8)
    if (!suggested.some((other) => other.addressLine === hit.addressLine && other.citySlug === hit.citySlug)) continue
    return hit
  }
  throw new Error('No San Diego address could be suggested back by the reader')
}

/** A ZIP of the county with several cities (the ZIP reference's and the files'), and one with exactly one. */
async function pickZips() {
  let many = null
  let single = null
  const seen = new Set()
  for (const row of await sampleRows(SAN_DIEGO, { n: 600, seed: `${SEED}z`, needTract: false })) {
    if (seen.has(row.zip)) continue
    seen.add(row.zip)
    const info = await lookupZip(row.zip)
    if (!info) continue
    if (info.cities.length > 1 && !many) many = info
    if (info.cities.length === 1 && !single) single = info
    if (many && single) break
  }
  if (!many || !single) throw new Error(`no ZIP with several cities (${many?.zip}) and one with a single city (${single?.zip}) among ${seen.size} ZIPs`)
  return { many, single }
}

const api = async (ctx, query, headers = {}) => {
  const response = await fetch(`${ctx.base}/api/addresses${query}`, { headers })
  const text = await response.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    // reported by the check that reads it
  }
  return { status: response.status, headers: response.headers, body }
}

const section = (html, id) => new RegExp(`<section[^>]*aria-labelledby="${id}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? null
const inputValue = (html, name) => {
  const tag = new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(html)?.[0] ?? ''
  return /value="([^"]*)"/.exec(tag)?.[1] ?? null
}

export default {
  name: 'suggest',
  phase: 'A',
  proves: 'the suggestion endpoint answers hits for a ZIP or a place and nothing for text it cannot use, limits one visitor to 120 requests a minute, /search finds addresses of the files without JavaScript, and the suggestion box and the ZIP lookup of the post form work in a browser',
  async run(ctx, t) {
    const hit = await pickSuggestable(ctx)
    const typed = typedFor(hit.addressLine)
    const path = barePath(hit)
    const { many, single } = await pickZips()
    t.note(`sampled ${hit.addressLine}, ${hit.city}, ${hit.state} ${hit.zip} -> ${path}; typed "${typed}"; ZIP with several cities ${many.zip} (${many.cities.map((city) => city.name).join(', ')}); ZIP with one city ${single.zip} (${single.cities[0].name})`)

    await t.step('the endpoint', async () => {
      const byZip = await api(ctx, `?q=${encodeURIComponent(typed)}&zip=${hit.zip}`)
      t.check('q and zip: 200 and JSON', byZip.status === 200 && Array.isArray(byZip.body?.hits) && /json/.test(byZip.headers.get('content-type') ?? ''), `${byZip.status} ${byZip.headers.get('content-type')}`)
      const found = byZip.body?.hits?.find((item) => item.line === hit.addressLine && item.path === path)
      t.check('the address is among the hits, with its city, state, ZIP and page path', Boolean(found) && found.city === hit.city && found.state === 'CA' && found.zip === hit.zip, JSON.stringify(byZip.body?.hits?.slice(0, 3)))
      t.check('at most 8 hits, and a hit holds nothing but line, city, state, zip and path', byZip.body.hits.length <= 8 && byZip.body.hits.every((item) => Object.keys(item).sort().join() === 'city,line,path,state,zip'), JSON.stringify(byZip.body.hits[0]))
      t.check('a 200 may be kept by the visitor for 5 minutes and is not indexed', byZip.headers.get('cache-control') === 'private, max-age=300' && /noindex/.test(byZip.headers.get('x-robots-tag') ?? ''), `${byZip.headers.get('cache-control')} / ${byZip.headers.get('x-robots-tag')}`)
      if (found) t.check('the path of the hit answers 200', (await ctx.fetchPage(found.path)).status === 200)

      const byPlace = await api(ctx, `?q=${encodeURIComponent(typed)}&place=${encodeURIComponent(`${hit.city}, CA`)}`)
      t.check(`q and place "${hit.city}, CA": the address is among the hits`, byPlace.status === 200 && byPlace.body?.hits?.some((item) => item.line === hit.addressLine), `${byPlace.status} ${JSON.stringify(byPlace.body?.hits?.slice(0, 2))}`)
      const byCity = await api(ctx, `?q=${encodeURIComponent(typed)}&state=ca&city=${hit.citySlug}`)
      t.check('q with state and city: the address is among the hits', byCity.status === 200 && byCity.body?.hits?.some((item) => item.line === hit.addressLine), `${byCity.status}`)

      const partial = await api(ctx, `?q=${encodeURIComponent(`${hit.number} ${hit.street.slice(0, 3)}`)}&zip=${hit.zip}`)
      t.check('a house number and the first 3 letters of the street: every hit starts with that house number', partial.status === 200 && partial.body.hits.length > 0 && partial.body.hits.every((item) => item.line.startsWith(`${hit.number} `)), JSON.stringify(partial.body?.hits?.map((item) => item.line)))

      for (const [label, query] of [
        ['q=abc with a ZIP', `?q=abc&zip=${hit.zip}`],
        ['a q of 2 characters', `?q=${hit.number.slice(0, 2)}&zip=${hit.zip}`],
        ['no place', `?q=${encodeURIComponent(typed)}`],
        ['a malformed ZIP and no other place', `?q=${encodeURIComponent(typed)}&zip=9561`],
        ['a place of 61 characters', `?q=${encodeURIComponent(typed)}&place=${'x'.repeat(61)}`],
        ['a place that names nothing', `?q=${encodeURIComponent(typed)}&place=Nowhereville`],
      ]) {
        const answer = await api(ctx, query)
        t.check(`${label}: 200 with no hits`, answer.status === 200 && JSON.stringify(answer.body) === '{"hits":[]}', `${answer.status} ${JSON.stringify(answer.body)}`)
      }

      const honolulu = await fetch(`${ctx.base}/api/addresses/zip?zip=96815`)
      const body = await honolulu.json()
      t.check('/api/addresses/zip?zip=96815: HI and Honolulu', honolulu.status === 200 && body.state === 'HI' && body.zip === '96815' && body.cities.some((city) => city.name === 'Honolulu' && typeof city.slug === 'string'), JSON.stringify(body))
      const unknown = await fetch(`${ctx.base}/api/addresses/zip?zip=00000`)
      t.check('/api/addresses/zip?zip=00000: 404, not kept', unknown.status === 404 && unknown.headers.get('cache-control') === 'no-store', `${unknown.status} ${unknown.headers.get('cache-control')}`)
      const bad = await fetch(`${ctx.base}/api/addresses/zip?zip=abc`)
      t.check('/api/addresses/zip?zip=abc: 404', bad.status === 404, `${bad.status}`)
      const multi = await (await fetch(`${ctx.base}/api/addresses/zip?zip=${many.zip}`)).json()
      t.check(`/api/addresses/zip?zip=${many.zip}: lists its ${many.cities.length} cities, the reference's first`, JSON.stringify(multi.cities.map((city) => city.slug)) === JSON.stringify(many.cities.map((city) => city.slug)), JSON.stringify(multi.cities))
    })

    await t.step('the limit', async () => {
      const octet = () => 1 + Math.floor(Math.random() * 250)
      const visitor = `198.51.100.${octet()}`
      const statuses = []
      let lastRefused
      for (let index = 0; index < 130; index += 1) {
        // What a proxy in front of the app would send: whatever the client claimed, then the address it saw.
        const answer = await api(ctx, '?q=abc', { 'x-forwarded-for': `${octet()}.${octet()}.${octet()}.${octet()}, ${visitor}` })
        statuses.push(answer.status)
        if (answer.status === 429) lastRefused = answer
      }
      t.check('the first 120 requests of one visitor are 200', statuses.slice(0, 120).every((status) => status === 200), statuses.slice(0, 120).join(' '))
      t.check('the 10 after that are 429', statuses.slice(120).every((status) => status === 429), statuses.slice(120).join(' '))
      const retry = Number(lastRefused?.headers.get('retry-after'))
      t.check('a 429 carries Retry-After (1 to 60 seconds), "error": "rate", empty hits and is not kept', retry >= 1 && retry <= 60 && lastRefused.body?.error === 'rate' && lastRefused.body.hits.length === 0 && lastRefused.headers.get('cache-control') === 'no-store', `${lastRefused?.headers.get('retry-after')} ${JSON.stringify(lastRefused?.body)}`)
      const zip = await fetch(`${ctx.base}/api/addresses/zip?zip=96815`, { headers: { 'x-forwarded-for': visitor } })
      t.check('the ZIP endpoint counts the same visitor', zip.status === 429, `${zip.status}`)
      const other = await api(ctx, '?q=abc', { 'x-forwarded-for': `203.0.113.${octet()}` })
      t.check('a request from another address is 200', other.status === 200, `${other.status}`)
    })

    await t.step('search without JavaScript', async () => {
      const line = hit.addressLine
      const checkCard = (label, page) => {
        const homes = section(page.html, 'ls-homes') ?? ''
        t.check(`${label}: status 200 and no unknown-place note`, page.status === 200 && !visibleText(page.html).includes(NOTE_UNKNOWN), `status ${page.status}`)
        t.check(`${label}: the address card links to its bare page`, homes.includes(`href="${path}"`) && visibleText(homes).includes(line) && visibleText(homes).includes(`${hit.city}, CA ${hit.zip}`), visibleText(homes).slice(0, 200))
        t.check(`${label}: the card says there is no listing yet`, visibleText(homes).includes('No listing yet. Open the page to claim or list this home.'))
      }
      checkCard('city and q', await ctx.fetchPage(`/search?city=${encodeURIComponent(`${hit.city}, CA`)}&q=${encodeURIComponent(line)}`))
      checkCard('ZIP and q', await ctx.fetchPage(`/search?city=${hit.zip}&q=${encodeURIComponent(line)}`))
      const whole = await ctx.fetchPage(`/search?q=${encodeURIComponent(`${line} ${hit.zip}`)}`)
      checkCard('the whole address in q', whole)
      t.check('the whole address in q keeps the text in the street field', inputValue(whole.html, 'q') === line.concat(' ', hit.zip), String(inputValue(whole.html, 'q')))
      const partial = await ctx.fetchPage(`/search?city=${hit.zip}&q=${encodeURIComponent(typed)}`)
      t.check('a typed beginning lists the address too', section(partial.html, 'ls-homes')?.includes(`href="${path}"`) === true)

      const named = await ctx.fetchPage(`/search?q=${encodeURIComponent(`${hit.city}, CA`)}`)
      t.check('a city and state in q: no unknown-place note, and the city field shows the place', named.status === 200 && !visibleText(named.html).includes(NOTE_UNKNOWN) && inputValue(named.html, 'city') === `${hit.city}, CA`, `city field "${inputValue(named.html, 'city')}"`)
      t.check('a city and state in q: the street field is empty and there is no address section', (inputValue(named.html, 'q') ?? '') === '' && section(named.html, 'ls-homes') === null)
      const zipOnly = await ctx.fetchPage(`/search?q=${hit.zip}`)
      t.check('a ZIP in q is a place, shown in the city field', zipOnly.status === 200 && !visibleText(zipOnly.html).includes(NOTE_UNKNOWN) && inputValue(zipOnly.html, 'city') === hit.zip, `city field "${inputValue(zipOnly.html, 'city')}"`)
      const nowhere = await ctx.fetchPage('/search?city=Nowhereville, ZZ')
      t.check('an unknown city shows the note and no results', visibleText(nowhere.html).includes(NOTE_UNKNOWN) && section(nowhere.html, 'ls-results') === null && section(nowhere.html, 'ls-homes') === null)
      const noNumber = await ctx.fetchPage(`/search?city=${hit.zip}&q=Zzzznotastreet`)
      t.check('a street without a house number asks for the number', visibleText(noNumber.html).includes('No address matches') && visibleText(noNumber.html).includes('Start with the house number, for example 7501 Sunrise Blvd.'))
      const noPlace = await ctx.fetchPage('/search?q=12+Zzzznotastreet+Road')
      t.check('a house number and street without a place asks for a place', visibleText(noPlace.html).includes('Add a city and state or a ZIP code to find an address.'))
      const absent = await ctx.fetchPage(`/search?city=${hit.zip}&q=${encodeURIComponent('9999999 Zzzznotastreet Road')}`)
      t.check('an address that is not in the files says so', visibleText(absent.html).includes('Check the spelling and the house number. Addresses come from open address data, and some areas are not covered yet.'))

      const sample = (await ctx.freeHomes())[0]
      const stored = await ctx.fetchPage(`/search?city=95610&q=${encodeURIComponent(sample.address_line)}`)
      const storedHomes = section(stored.html, 'ls-homes') ?? ''
      t.check(`a home with a row (${sample.address_line}) shows as a home card when searched by its address`, storedHomes.includes(`href="/ca/${sample.city_slug}/${sample.address_slug}"`) && storedHomes.includes('class="card pr-tile"') && storedHomes.includes('Illustration'), visibleText(storedHomes).slice(0, 200))
      const plain = await ctx.fetchPage(`/search?q=${encodeURIComponent(sample.address_line)}`)
      t.check('the same home is found with no place at all', (section(plain.html, 'ls-homes') ?? '').includes(`href="/ca/${sample.city_slug}/${sample.address_slug}"`))
    })

    await t.step('search with JavaScript', async () => {
      const { page, problems } = await ctx.launch()
      await page.goto(`${ctx.base}/search`)
      await page.getByLabel('City or ZIP').fill(hit.zip)
      await page.getByLabel('Street address').fill(typed)
      const option = page.locator('datalist option').first()
      await option.waitFor({ state: 'attached', timeout: 20_000 })
      const values = await page.locator('datalist option').evaluateAll((nodes) => nodes.map((node) => ({ value: node.getAttribute('value'), label: node.getAttribute('label') })))
      t.check('a datalist option holds the address line, labelled with its city, state and ZIP', values.some((item) => item.value === hit.addressLine && item.label === `${hit.city}, CA ${hit.zip}`), JSON.stringify(values.slice(0, 3)))
      t.check('the input is tied to the datalist', (await page.locator('#address').getAttribute('list')) === (await page.locator('datalist').getAttribute('id')))
      const live = await page.locator('.pr-search [role=status]').innerText()
      t.check('the live region says how many suggestions there are', /^\d+ suggestions?$/.test(live), live)
      t.check('the live region is polite', (await page.locator('.pr-search [role=status]').getAttribute('aria-live')) === 'polite')
      await page.getByLabel('Street address').fill('abc')
      await page.waitForFunction(() => document.querySelectorAll('datalist option').length === 0)
      t.check('text that does not start with a digit clears the options', (await page.locator('datalist option').count()) === 0)
      await page.getByLabel('Street address').fill(hit.addressLine)
      await page.getByRole('button', { name: 'Search' }).click()
      await page.waitForURL(/\/search\?/)
      t.check('submitting the box finds the address card', (await page.locator(`a[href="${path}"]`).count()) === 1, page.url())
      t.check('no console problems on the search page', problems.length === 0, [...new Set(problems)].join(' | '))
    })

    await t.step('the post form', async () => {
      const user = await ctx.newUser('suggest')
      const { page, problems } = await ctx.launch()
      await ctx.signIn(page, user.email, user.password, '/account/listings/new')
      await page.waitForURL(`${ctx.base}/account/listings/new`)

      const labels = await page.locator('.ls-fieldset').first().locator('label').allInnerTexts()
      t.check('in "The home" the fields come in the order ZIP code, Street address, Unit', JSON.stringify(labels) === JSON.stringify(['ZIP code', 'Street address', 'Unit (optional)']), JSON.stringify(labels))
      t.check('the autofill attributes are postal-code, address-line1 and address-line2', (await page.locator('#lf-zip').getAttribute('autocomplete')) === 'postal-code' && (await page.locator('#lf-address_line').getAttribute('autocomplete')) === 'address-line1' && (await page.locator('#lf-unit').getAttribute('autocomplete')) === 'address-line2')
      t.check('the hint under the ZIP is shown', await page.getByText('We use the ZIP code to find the city and to suggest addresses.').isVisible())
      t.check('the form always carries the hidden state and city_slug', (await page.locator('input[type=hidden][name=state]').count()) === 1 && (await page.locator('input[type=hidden][name=city_slug]').count()) === 1)

      await page.getByLabel('ZIP code').fill(hit.zip)
      await page.getByLabel('Street address').fill(typed)
      await page.locator('datalist option').first().waitFor({ state: 'attached', timeout: 20_000 })
      const values = await page.locator('datalist option').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('value')))
      t.check('after the ZIP, typing the beginning of an address suggests it', values.includes(hit.addressLine), JSON.stringify(values.slice(0, 4)))

      await page.getByLabel('ZIP code').fill(many.zip)
      // The select of the ZIP typed before (when that one has several cities too) stays until the new
      // answer arrives, so wait for the new ZIP's options, not just for a select.
      await page
        .waitForFunction(
          (slugs) => JSON.stringify([...(document.querySelector('#lf-city_slug')?.options ?? [])].map((option) => option.value)) === JSON.stringify(slugs),
          many.cities.map((city) => city.slug),
          { timeout: 20_000 },
        )
        .catch(() => {})
      const choices = await page.locator('#lf-city_slug option').evaluateAll((nodes) => nodes.map((node) => ({ slug: node.getAttribute('value'), name: node.textContent })))
      t.check(`a ZIP with several cities (${many.zip}) shows the City select with those cities`, JSON.stringify(choices) === JSON.stringify(many.cities.map((city) => ({ slug: city.slug, name: city.name }))), JSON.stringify(choices))
      t.check('the select is labelled City and takes the first city, which the form posts as city_slug', (await page.getByLabel('City', { exact: true }).count()) === 1 && (await page.locator('#lf-city_slug').inputValue()) === many.cities[0].slug && (await page.locator('input[name=city_slug]').inputValue()) === many.cities[0].slug)
      t.check('state holds the ZIP\'s state', (await page.locator('input[name=state]').inputValue()) === many.state)
      const second = many.cities[1].slug
      await page.locator('#lf-city_slug').selectOption(second)
      t.check('choosing another city changes the value that is posted', (await page.locator('input[name=city_slug]').inputValue()) === second)

      await page.getByLabel('ZIP code').fill(single.zip)
      await page.waitForFunction(() => document.querySelectorAll('#lf-city_slug').length === 0, null, { timeout: 20_000 })
      await page.waitForFunction((slug) => document.querySelector('input[name=city_slug]')?.value === slug, single.cities[0].slug, { timeout: 20_000 })
      t.check(`a ZIP with one city (${single.zip}) shows no select, and the hidden city_slug is that city`, (await page.locator('#lf-city_slug').count()) === 0 && (await page.locator('input[name=city_slug]').inputValue()) === single.cities[0].slug)

      await page.getByLabel('ZIP code').fill('00000')
      await page.waitForFunction(() => document.querySelector('input[name=city_slug]')?.value === '' && document.querySelector('input[name=state]')?.value === '')
      t.check('an unknown ZIP clears both hints and shows no select', (await page.locator('#lf-city_slug').count()) === 0)

      // The form reached from a bare page keeps the place of its address after the lookup has answered.
      const answered = page.waitForResponse((response) => response.url().includes('/api/addresses/zip'))
      await page.goto(`${ctx.base}/account/listings/new?at=${hit.state.toLowerCase()}/${hit.citySlug}/${hit.addressSlug}`)
      t.check('the form from a bare page is prefilled with the address and the ZIP', (await page.getByLabel('Street address').inputValue()) === hit.addressLine && (await page.getByLabel('ZIP code').inputValue()) === hit.zip)
      t.check('the ZIP lookup ran for the prefilled ZIP and answered 200', (await answered).status() === 200)
      await page.waitForTimeout(400)
      const place = async () => ({
        state: await page.locator('input[name=state]').inputValue(),
        city: await page.locator('input[name=city_slug]').inputValue(),
      })
      const kept = await place()
      t.check('state and city_slug still hold the address\'s own values after the lookup', kept.state === hit.state && kept.city === hit.citySlug, JSON.stringify(kept))
      if (await page.locator('#lf-city_slug').count()) t.check('where the ZIP has several cities, the City select shows the address\'s own city', (await page.locator('#lf-city_slug').inputValue()) === hit.citySlug)
      t.check('no console problems in the post form', problems.length === 0, [...new Set(problems)].join(' | '))
    })
  },
}
