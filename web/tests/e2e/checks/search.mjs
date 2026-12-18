// search: each filter narrows as the database says it should.
import { PAGE_SIZE } from '../../../lib/listings/config.ts'
import { formatPrice, formatStreet } from '../../../lib/listings/format.ts'
import { insertListings } from '../data.mjs'
import { checkPageHtml } from '../lib/page.mjs'
import { canonicalLinks, h1Texts, visibleText } from '../lib/html.mjs'
import { publicListings } from '../pages.mjs'
import { randomId } from '../harness.mjs'

const section = (html, id) => new RegExp(`<section[^>]*aria-labelledby="${id}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? null
const cardStreets = (html) => [...html.matchAll(/class="pr-split"><h3>([\s\S]*?)<\/h3>/g)].map((match) => visibleText(match[1]))
const resultTotal = (html) => {
  const heading = /<h2 id="ls-results">([\s\S]*?)<\/h2>/.exec(html)
  return heading ? Number(visibleText(heading[1]).split(' ')[0].replace(/,/g, '')) : null
}

export default {
  name: 'search',
  phase: 'A',
  proves: 'every /search filter returns exactly the listings the database says match; garbage input is harmless; a search equal to a landing page is canonical to it; the GET form works without JavaScript',
  async run(ctx, t) {
    const origin = ctx.siteUrl
    const cityBase = '/ca/citrus-heights'

    // Temporary data for the cases the seed cannot show: a 5-bedroom rental (the "4 or more" bucket)
    // and enough rentals for a second page.
    const free = await ctx.freeHomes()
    const home = free[0]
    const users = []
    for (let index = 0; index < 3; index += 1) users.push(await ctx.newUser(`pages${index}`))
    const five = await insertListings(ctx, [
      { property_id: home.id, posted_by: users[0].id, kind: 'rent', price_cents: 310_000, beds: 5, baths: 3, sqft: 2600, title: 'Verification five bedroom' },
    ])
    t.check('a temporary 5-bedroom rental was created for the "4 or more" case', five.length === 1)

    const live = async () => (await publicListings(ctx))

    const run = async (label, query, predicate, { extra } = {}) => {
      const rows = (await live()).filter(predicate)
      const page = await ctx.fetchPage(`/search?${query}`)
      t.check(`${label}: status 200`, page.status === 200, `got ${page.status}`)
      const results = section(page.html, 'ls-results')
      const total = resultTotal(page.html)
      t.check(`${label}: the page counts ${rows.length} result(s), as the database does`, total === rows.length, `page says ${total}`)
      if (results !== null && rows.length <= PAGE_SIZE) {
        const found = cardStreets(results).sort()
        const wanted = rows.map((row) => formatStreet(row)).sort()
        t.check(`${label}: shows exactly those listings`, JSON.stringify(found) === JSON.stringify(wanted), `page ${JSON.stringify(found)} vs database ${JSON.stringify(wanted)}`)
        for (const row of rows) {
          t.check(`${label}: shows ${formatStreet(row)} at ${formatPrice(row.price_cents, row.kind)}`, visibleText(results).includes(formatPrice(row.price_cents, row.kind)))
        }
      }
      if (extra) await extra(page, rows)
      return { page, rows }
    }

    const baseline = { rent: (await live()).filter((row) => row.kind === 'rent').length, sale: (await live()).filter((row) => row.kind === 'sale').length }
    const narrows = (label, rows, of) => t.check(`${label}: narrows the results (${rows.length} of ${of})`, rows.length > 0 && rows.length < of, `${rows.length} of ${of}`)

    console.log('\n  kind')
    await run('kind=rent', 'kind=rent', (row) => row.kind === 'rent')
    await run('kind=sale', 'kind=sale', (row) => row.kind === 'sale')
    await run('no kind (defaults to rent)', '', (row) => row.kind === 'rent')

    console.log('\n  price')
    for (const [label, query, predicate] of [
      ['rent min=2000', 'kind=rent&min=2000', (row) => row.kind === 'rent' && row.price_cents >= 200_000],
      ['rent max=2000', 'kind=rent&max=2000', (row) => row.kind === 'rent' && row.price_cents <= 200_000],
      ['rent min=1500 max=2500', 'kind=rent&min=1500&max=2500', (row) => row.kind === 'rent' && row.price_cents >= 150_000 && row.price_cents <= 250_000],
      ['rent min=$1,895 (dollar sign and comma)', 'kind=rent&min=%241%2C895&max=1895', (row) => row.kind === 'rent' && row.price_cents === 189_500],
      ['sale min=300000', 'kind=sale&min=300000', (row) => row.kind === 'sale' && row.price_cents >= 30_000_000],
      ['sale max=500000', 'kind=sale&max=500000', (row) => row.kind === 'sale' && row.price_cents <= 50_000_000],
      ['rent max=100 (nothing that cheap)', 'kind=rent&max=100', () => false],
    ]) {
      const { rows } = await run(label, query, predicate)
      if (rows.length) narrows(label, rows, baseline[query.includes('kind=sale') ? 'sale' : 'rent'])
    }

    console.log('\n  bedrooms and bathrooms')
    for (const [label, query, predicate] of [
      ['rent beds=1', 'kind=rent&beds=1', (row) => row.kind === 'rent' && Number(row.beds) === 1],
      ['rent beds=2', 'kind=rent&beds=2', (row) => row.kind === 'rent' && Number(row.beds) === 2],
      ['rent beds=0 (studio, none listed)', 'kind=rent&beds=0', (row) => row.kind === 'rent' && Number(row.beds) === 0],
      ['rent beds=4 ("4 or more": the 4-bedroom and the 5-bedroom)', 'kind=rent&beds=4', (row) => row.kind === 'rent' && Number(row.beds) >= 4],
      ['sale beds=4', 'kind=sale&beds=4', (row) => row.kind === 'sale' && Number(row.beds) >= 4],
      ['rent baths=2 (2 or more)', 'kind=rent&baths=2', (row) => row.kind === 'rent' && Number(row.baths) >= 2],
      ['rent baths=1.5', 'kind=rent&baths=1.5', (row) => row.kind === 'rent' && Number(row.baths) >= 1.5],
      ['rent baths=3 (the 3-bath rental is the temporary one)', 'kind=rent&baths=3', (row) => row.kind === 'rent' && Number(row.baths) >= 3],
      ['sale baths=3', 'kind=sale&baths=3', (row) => row.kind === 'sale' && Number(row.baths) >= 3],
      ['rent beds=2 baths=1 max=2000', 'kind=rent&beds=2&baths=1&max=2000', (row) => row.kind === 'rent' && Number(row.beds) === 2 && Number(row.baths) >= 1 && row.price_cents <= 200_000],
    ]) {
      const { rows } = await run(label, query, predicate)
      if (rows.length && !label.includes('baths=1.5')) narrows(label, rows, baseline[query.includes('kind=sale') ? 'sale' : 'rent'])
    }
    const four = (await live()).filter((row) => row.kind === 'rent' && Number(row.beds) >= 4)
    t.check('the "4 or more" bucket really holds two different bedroom counts', new Set(four.map((row) => Number(row.beds))).size >= 2, JSON.stringify(four.map((row) => row.beds)))

    console.log('\n  city and ZIP')
    const all = (kind) => (row) => row.kind === kind
    await run('city by name', 'kind=rent&city=Citrus+Heights', all('rent'))
    await run('city by name with state', 'kind=rent&city=Citrus+Heights%2C+CA', all('rent'))
    await run('city by slug', 'kind=rent&city=citrus-heights', all('rent'))
    await run('city by ZIP', 'kind=rent&city=95610', (row) => row.kind === 'rent' && row.zip === '95610')
    await run('zip parameter', 'kind=sale&zip=95610', (row) => row.kind === 'sale' && row.zip === '95610')
    await run('city typed into the address box (q)', 'kind=rent&q=Citrus+Heights', all('rent'))
    for (const [label, query] of [['an unknown city', 'kind=rent&city=Nowhereville'], ['an unknown ZIP', 'kind=rent&city=00000'], ['an unknown ZIP in the zip parameter', 'kind=sale&zip=00000']]) {
      const page = await ctx.fetchPage(`/search?${query}`)
      t.check(`${label}: status 200`, page.status === 200, `got ${page.status}`)
      const text = visibleText(page.html)
      t.check(`${label}: says we could not find that city or ZIP code`, text.includes('We could not find that city or ZIP code. Enter a city with its state, for example San Diego, CA, or a 5-digit ZIP code.'), text.slice(0, 200))
      t.check(`${label}: shows no listing results`, resultTotal(page.html) === null && section(page.html, 'ls-results') === null)
    }
    for (const [label, query] of [['a ZIP outside Citrus Heights (90210)', 'kind=rent&city=90210'], ['a ZIP outside Citrus Heights in the zip parameter (94105)', 'kind=sale&zip=94105']]) {
      const page = await ctx.fetchPage(`/search?${query}`)
      const text = visibleText(page.html)
      t.check(`${label}: is a place now, so no unknown-place note, and no listing matches`, page.status === 200 && !text.includes('We could not find that city or ZIP code') && resultTotal(page.html) === 0, `status ${page.status}, total ${resultTotal(page.html)}`)
    }

    console.log('\n  street name (q)')
    {
      const rows = (await live()).filter((row) => row.kind === 'rent' && row.address_line.toLowerCase().includes('quillfeather'))
      const homes = (await ctx.db.from('properties').select('address_line,unit,address_slug').ilike('address_line', '%quillfeather%').order('address_slug')).data
      const page = await ctx.fetchPage('/search?kind=rent&q=Quillfeather')
      t.check('q=Quillfeather: status 200', page.status === 200)
      t.check(`q=Quillfeather: ${rows.length} rental(s) match (database)`, resultTotal(page.html) === rows.length && rows.length > 0, `page ${resultTotal(page.html)}`)
      const homesSection = section(page.html, 'ls-homes')
      t.check('q=Quillfeather: has the "Homes matching this address" section', homesSection !== null)
      const shown = homesSection ? cardStreets(homesSection).sort() : []
      t.check(`q=Quillfeather: lists the ${homes.length} homes on that street`, JSON.stringify(shown) === JSON.stringify(homes.map(formatStreet).sort()), `page ${JSON.stringify(shown)}`)
      t.check('q=Quillfeather: offers to claim', visibleText(page.html).includes('Own one of these homes?'))
      const none = await ctx.fetchPage('/search?kind=rent&q=Zzzznotastreet')
      t.check('q=unknown street: says no address matches', visibleText(none.html).includes('No address matches'))
      const prefix = await ctx.fetchPage('/search?kind=rent&q=7716+Emberg')
      t.check('q=7716 Emberg: finds the home by the start of its address', visibleText(section(prefix.html, 'ls-homes') ?? '').includes('7716 Emberglass Lane'))
    }

    console.log('\n  pagination')
    {
      const homeForPages = free[1]
      const rows = []
      for (let index = 0; index < 27; index += 1) {
        rows.push({ property_id: homeForPages.id, posted_by: users[index % 3].id, kind: 'rent', price_cents: 120_000 + index * 100, beds: 2, baths: 1, title: `Verification page listing ${index}` })
      }
      await insertListings(ctx, rows)
      const total = (await live()).filter((row) => row.kind === 'rent').length
      const pageCount = Math.ceil(total / PAGE_SIZE)
      t.check('there are enough rentals for a second page', pageCount >= 2, `${total} rentals`)
      for (let number = 1; number <= pageCount; number += 1) {
        const page = await ctx.fetchPage(`/search?kind=rent${number > 1 ? `&page=${number}` : ''}`)
        const results = section(page.html, 'ls-results') ?? ''
        const cards = (results.match(/class="card pr-tile"/g) ?? []).length
        const expected = number < pageCount ? PAGE_SIZE : total - PAGE_SIZE * (pageCount - 1)
        t.check(`page ${number} of ${pageCount} shows ${expected} cards`, cards === expected, `${cards} cards`)
        t.check(`page ${number}: still counts ${total} in all`, resultTotal(page.html) === total, `${resultTotal(page.html)}`)
        t.check(`page ${number}: pagination links to the other pages`, number === 1 ? /aria-label="Next page"/.test(page.html) : /aria-label="Previous page"/.test(page.html))
        t.check(`page ${number}: marks itself aria-current`, new RegExp(`aria-current="page"[^>]*>${number}<`).test(page.html) || new RegExp(`aria-label="Page ${number}"[^>]*aria-current="page"`).test(page.html) || new RegExp(`aria-current="page"[^>]*aria-label="Page ${number}"`).test(page.html))
      }
      const page1 = await ctx.fetchPage('/search?kind=rent')
      const page2 = await ctx.fetchPage('/search?kind=rent&page=2')
      const price = (html) => [...(section(html, 'ls-results') ?? '').matchAll(/class="ls-price">([^<]*)</g)].map((match) => match[1])
      const overlap = price(page1.html).filter((value, index) => price(page2.html).includes(value) && value !== '')
      t.check('page 2 repeats nothing from page 1 (all listing prices here are distinct)', overlap.length === 0 || new Set(price(page1.html)).size < price(page1.html).length, overlap.join(', '))
      const beyond = await ctx.fetchPage(`/search?kind=rent&page=${pageCount + 5}`)
      t.check('a page past the end is an empty page, not an error', beyond.status === 200 && /No rentals match these filters/.test(visibleText(beyond.html)), `status ${beyond.status}`)
      const garbage = await ctx.fetchPage('/search?kind=rent&page=abc')
      t.check('page=abc is page 1', garbage.status === 200 && resultTotal(garbage.html) === total && (section(garbage.html, 'ls-results').match(/class="card pr-tile"/g) ?? []).length === PAGE_SIZE)
    }

    console.log('\n  garbage parameters')
    for (const query of [
      'kind=zzz&min=abc&max=-5&beds=99&baths=x&page=-1',
      'city=%00&q=%25_%5C%27%22%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      `q=${'a'.repeat(5000)}&city=${'b'.repeat(500)}`,
      'min=99999999999999999999&max=1e9&beds=1.5&baths=2.5&zip=abcde',
      'kind=rent&kind=sale&min=1&min=2',
      'q=%2C%28%29%2A%22+OR+1%3D1',
    ]) {
      const page = await ctx.fetchPage(`/search?${query}`)
      t.check(`garbage "${query.slice(0, 60)}": status 200, the search page, no error`, page.status === 200 && h1Texts(page.html).join('|') === 'Search' && !/Application error|Internal Server Error/i.test(page.html), `status ${page.status}, h1 ${JSON.stringify(h1Texts(page.html))}`)
      t.check(`garbage "${query.slice(0, 60)}": the script text is not injected as markup`, !/<script>alert\(1\)/.test(page.html))
    }

    console.log('\n  canonical and noindex')
    for (const [query, canonical] of [
      ['kind=rent&city=citrus-heights', `${origin}${cityBase}/rentals`],
      ['kind=sale&city=citrus-heights', `${origin}${cityBase}/homes-for-sale`],
      ['kind=rent&city=citrus-heights&beds=2&max=2000', `${origin}${cityBase}/rentals/2-bedroom/under-2000`],
      ['kind=rent&city=Citrus+Heights&beds=4', `${origin}${cityBase}/rentals/4-bedroom`],
      ['kind=sale&city=citrus-heights&max=500000', `${origin}${cityBase}/homes-for-sale/under-500000`],
      ['kind=rent&city=citrus-heights&min=1500', `${origin}/search`],
      ['kind=rent&city=citrus-heights&max=2100', `${origin}/search`],
      ['kind=rent&city=95610', `${origin}/search`],
      ['kind=rent&city=citrus-heights&q=Quill', `${origin}/search`],
      ['kind=rent', `${origin}/search`],
      ['', `${origin}/search`],
    ]) {
      const page = await ctx.fetchPage(`/search${query ? `?${query}` : ''}`)
      const found = canonicalLinks(page.html)
      t.check(`/search?${query}: canonical is ${canonical.replace(origin, '')}`, found.length === 1 && found[0] === canonical, `canonical ${JSON.stringify(found)}`)
      t.check(`/search?${query}: noindex, follow`, /<meta name="robots" content="noindex, follow"\/>/.test(page.html))
    }
    {
      const page = await ctx.fetchPage('/search?kind=rent')
      t.results_(
        checkPageHtml(page.html, { h1: 'Search', canonical: `${origin}/search`, noindex: true, verificationToken: ctx.verificationToken, minJsonLd: 0 }),
        '/search?kind=rent: ',
      )
    }

    console.log('\n  the GET form without JavaScript')
    {
      const { page, problems } = await ctx.launch({ javaScriptEnabled: false })
      await page.goto(`${ctx.base}/search`)
      await page.getByRole('radio', { name: 'Buy' }).check({ force: true })
      await page.getByLabel('Max price ($)').fill('500000')
      await page.getByRole('button', { name: 'Search' }).click()
      await page.waitForURL(/\/search\?/)
      const url = new URL(page.url())
      t.check('submitting the form puts the filters in the URL', url.searchParams.get('kind') === 'sale' && url.searchParams.get('max') === '500000', url.search)
      const expected = (await live()).filter((row) => row.kind === 'sale' && row.price_cents <= 50_000_000)
      const heading = await page.locator('#ls-results').innerText()
      t.check(`the results heading counts ${expected.length} homes for sale (database)`, Number(heading.split(' ')[0]) === expected.length, heading)
      t.check('the form keeps the submitted values', (await page.getByLabel('Max price ($)').inputValue()) === '500000' && (await page.getByRole('radio', { name: 'Buy' }).isChecked()))
      await page.getByLabel('Street address').fill('Lanternmoss')
      await page.getByRole('button', { name: 'Search' }).click()
      await page.waitForURL(/q=Lanternmoss/)
      t.check('a street name typed into the form finds homes without JavaScript', (await page.locator('section[aria-labelledby=ls-homes]').count()) === 1 && (await page.locator('section[aria-labelledby=ls-homes]').innerText()).includes('Lanternmoss'))
      t.check('no console problems without JavaScript', problems.length === 0, problems.join(' | '))
    }
  },
}
