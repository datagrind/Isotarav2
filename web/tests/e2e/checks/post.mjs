// post: a new user posts a rental with a photo; management actions; the rules for homes a user added.
import { cleanupUser, insertListings } from '../data.mjs'
import { PASSWORD, SCREENS, randomId, savePng } from '../harness.mjs'
import { h1Texts, metaValues, visibleText } from '../lib/html.mjs'

export default {
  name: 'post',
  phase: 'A',
  proves: 'posting a rental works end to end and shows on its page, landing page and search; pause, resume, renew and close behave; a ZIP outside Citrus Heights creates a user home in the first city of its ZIP (90210 is in Los Angeles County, which is not in the address files); a user-added home is indexable only while it has a public listing',
  async run(ctx, t) {
    const stamp = randomId(6)
    const email = `verify-poster-${stamp}@example.test`
    const street = `${10000 + Math.floor(Math.random() * 89999)} Verifyquill Court`
    const slug = street.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const publicPath = `/ca/citrus-heights/${slug}`
    const title = `Bright three bedroom near the park ${stamp}`
    const landingPath = '/ca/citrus-heights/rentals/3-bedroom/under-2500'
    cleanupUser(ctx, email)

    const countRows = async (table) => {
      const { count, error } = await ctx.db.from(table).select('id', { count: 'exact', head: true })
      if (error) throw new Error(error.message)
      return count
    }
    const { page, context, problems } = await ctx.launch()
    let shortId
    let listingId

    await t.step('sign up through /post', async () => {
      await page.goto(`${ctx.base}/post`)
      t.check('/post has one h1', (await page.locator('h1').count()) === 1, await page.locator('h1').innerText())
      await page.getByRole('link', { name: 'Start your listing' }).click()
      await page.waitForURL(/sign-in/)
      t.check('a signed-out start goes through sign-in and keeps the form as next', /next=%2Faccount%2Flistings%2Fnew/.test(page.url()), page.url())
      await page.getByRole('link', { name: 'Create an account' }).click()
      await page.waitForURL(/sign-up/)
      await page.getByLabel('Full name').fill('Poster Tester')
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill(PASSWORD)
      await page.getByRole('button', { name: /Create account/ }).click()
      await page.waitForURL('**/account/listings/new')
      t.check('signed up and returned to the new-listing form', true)
    })

    await t.step('empty submit', async () => {
      await page.getByLabel('Bedrooms').fill('3')
      await page.getByLabel('Unit label (optional)').fill('Main house')
      await page.getByLabel('Name', { exact: true }).fill('')
      await page.getByLabel('Email').fill('')
      await page.getByRole('button', { name: 'Post listing' }).click()
      await page.locator('#lf-address_line-error').waitFor()
      for (const field of ['address_line', 'zip', 'price', 'title', 'description', 'contact_name', 'contact_email']) {
        const shown = await page.locator(`#lf-${field}-error`).count()
        t.check(`an empty submit shows the error for ${field}`, shown === 1, shown ? await page.locator(`#lf-${field}-error`).innerText() : 'no error element')
      }
      t.check('an empty submit keeps the bedrooms and unit label typed', (await page.getByLabel('Bedrooms').inputValue()) === '3' && (await page.getByLabel('Unit label (optional)').inputValue()) === 'Main house')
      t.check('the error summary is an alert', (await page.locator('form [role=alert]').count()) >= 1)
    })

    await t.step('a ZIP outside Citrus Heights', async () => {
      // 90210 is in Los Angeles County, which is not in the address files: the home is a `user` home
      // placed by the ZIP reference.
      const propertiesBefore = await countRows('properties')
      const listingsBefore = await countRows('listings')
      const hillsStreet = `${10000 + Math.floor(Math.random() * 89999)} Verifybeverly Drive`
      const hillsSlug = hillsStreet.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      await page.getByLabel('Street address').fill(hillsStreet)
      await page.getByLabel('ZIP code').fill('90210')
      await page.getByLabel(/Monthly rent|Asking price/).fill('6450')
      await page.getByLabel('Title').fill(`Hillside rental ${stamp}`)
      await page.getByLabel('Description').fill('A hillside rental with a view.')
      await page.getByLabel('Name', { exact: true }).fill('Poster Tester')
      await page.getByLabel('Email').fill(email)
      await page.getByRole('button', { name: 'Post listing' }).click()
      await page.waitForURL(/\/account\/listings\/[0-9a-f-]{36}\/edit\?created=1/)
      t.check('posting in 90210 creates one home and one listing', (await countRows('properties')) === propertiesBefore + 1 && (await countRows('listings')) === listingsBefore + 1)
      const home = ctx.sql(`select p.source, p.city, p.state, p.zip, p.county is not null, p.created_by = (select id from auth.users where email='${email}') from listings.properties p where p.address_slug='${hillsSlug}'`)
      // The ZIP reference lists Los Angeles first and Beverly Hills second for 90210; with no place hint the first city is used.
      t.check('the home is a user home in Los Angeles, CA (first city of 90210) with the typed ZIP and a county, created by the poster', home === 'user|Los Angeles|CA|90210|t|t', home)
      const county = ctx.sql(`select county from listings.properties where address_slug='${hillsSlug}'`)
      t.check('its county is a Los Angeles one', county.startsWith('Los Angeles'), county)
      await page.goto(`${ctx.base}/account/listings/new`)
    })

    await t.step('a valid rental at a new address', async () => {
      const before = await countRows('properties')
      // Read the sitemaps first, so a cached copy from before the post exists.
      const indexBefore = await ctx.fetchPage('/sitemap.xml')
      const fileBefore = await ctx.fetchPage('/sitemaps/listings-1.xml')
      t.check('before the post no sitemap lists the address', indexBefore.status === 200 && !fileBefore.html.includes(publicPath), `index ${indexBefore.status}, file ${fileBefore.status}`)
      await page.getByLabel('Street address').fill(street)
      await page.getByLabel('ZIP code').fill('95610')
      await page.getByLabel(/Monthly rent|Asking price/).fill('2450')
      await page.getByLabel('Title').fill(title)
      await page.getByLabel('Description').fill('A bright three bedroom home with a fenced yard.\nPets considered.')
      await page.getByLabel('Name', { exact: true }).fill('Poster Tester')
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Bedrooms').fill('3')
      await page.getByLabel('Unit label (optional)').fill('Main house')
      await page.getByLabel('Bathrooms').fill('2')
      await page.getByLabel('Living area (sq ft)').fill('1,400')
      await page.getByRole('button', { name: 'Post listing' }).click()
      await page.waitForURL(/\/account\/listings\/[0-9a-f-]{36}\/edit\?created=1/)
      t.check('a valid post lands on the edit page with ?created=1', true)
      t.check('exactly one new home row for the new address', (await countRows('properties')) === before + 1)
      t.check('"Your listing is live" notice', await page.getByText('Your listing is live').isVisible())
      const shareHref = await page.locator('.ls-share-url').first().getAttribute('href')
      shortId = shareHref.split('/l/')[1]
      t.check('the notice carries the absolute share link', new RegExp(`^${ctx.siteUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/l/[a-z0-9]{8}$`).test(shareHref), shareHref)
      t.check('the notice carries the public link', (await page.getByRole('link', { name: 'See it on its public page' }).getAttribute('href')) === publicPath)
      const row = ctx.sql(`select p.address_slug, p.source, p.is_sample, l.status, l.source, l.price_cents, (l.expires_at - now()) > interval '59 days' from listings.listings l join listings.properties p on p.id=l.property_id where l.short_id='${shortId}'`)
      t.check('the database row is as expected (slug, user source, not sample, active, 245000 cents, ~60 days)', row === `${slug}|user|f|active|user|245000|t`, row)
      listingId = page.url().match(/listings\/([0-9a-f-]{36})\/edit/)[1]
    })

    await t.step('photo', async () => {
      await page.locator('input[type=file]').setInputFiles(savePng('post-photo.png', 640, 400, [122, 164, 140]))
      await page.locator('.ls-photos li').first().waitFor({ timeout: 20000 })
      t.check('the photo is uploaded and listed', (await page.locator('.ls-photos li').count()) === 1)
      t.check('the photo row is in the database', ctx.sql(`select count(*) from listings.listing_photos where listing_id='${listingId}'`) === '1')
    })

    await t.step('the public page, landing page and search', async () => {
      const response = await ctx.fetchPage(publicPath)
      t.check(`the home page exists at the expected slug (${publicPath})`, response.status === 200, `got ${response.status}`)
      t.check('the page shows the price, the title and the photo', response.html.includes('$2,450') && response.html.includes(title) && /listing-photos\/[^"]+\.png/.test(response.html))
      t.check('the page has one h1: the street', h1Texts(response.html).join('|') === street, JSON.stringify(h1Texts(response.html)))
      t.check('the contact details are not in the public HTML', !response.html.includes(email) && !response.html.includes('Poster Tester'))
      t.check('while the listing is public the home page has no noindex (a user-added home with a listing)', !/noindex/.test(metaValues(response.html, 'robots').join(',')), metaValues(response.html, 'robots').join(','))
      const landing = await ctx.fetchPage(landingPath)
      t.check('the matching landing page lists it', landing.html.includes(street))
      const search = await ctx.fetchPage(`/search?kind=rent&q=Verifyquill`)
      t.check('/search lists it', search.html.includes(street))
      const view = await ctx.dataApi(`sitemap_properties?address_slug=eq.${slug}&select=address_slug,has_listing,is_sample`)
      t.check('while the listing is public the home has a row in sitemap_properties (publishable key)', view.body?.length === 1 && view.body[0].has_listing === true && view.body[0].is_sample === false, JSON.stringify(view))
      const index = await ctx.fetchPage('/sitemap.xml')
      const file = await ctx.fetchPage('/sitemaps/listings-1.xml')
      t.check('right after the post the sitemap index lists listings-1.xml', index.status === 200 && index.html.includes(`${ctx.siteUrl}/sitemaps/listings-1.xml`), `status ${index.status}`)
      t.check('right after the post that file lists the new home', file.status === 200 && file.html.includes(`<loc>${ctx.siteUrl}${publicPath}</loc>`), `status ${file.status}`)
      await page.goto(`${ctx.base}${publicPath}`)
      await page.getByRole('button', { name: 'Show contact' }).click()
      await page.getByText('Poster Tester').waitFor()
      t.check('"Show contact" reveals the contact on request', await page.getByText(email).first().isVisible())
    })

    await t.step('the listings list', async () => {
      await page.goto(`${ctx.base}/account/listings`)
      t.check('the listing appears in /account/listings', await page.getByRole('heading', { name: street }).isVisible())
      await page.screenshot({ path: `${SCREENS}/post-listings-1440.png`, fullPage: true }).catch(() => {})
    })

    await t.step('a listing at an existing sample address', async () => {
      const sample = (await ctx.freeHomes())[1]
      const sampleStreet = sample.unit ? `${sample.address_line} ${sample.unit}` : sample.address_line
      const before = await countRows('properties')
      await page.goto(`${ctx.base}/account/listings/new`)
      await page.getByLabel('Street address').fill(sampleStreet)
      await page.getByLabel('ZIP code').fill('95610')
      await page.getByRole('radio', { name: 'For sale' }).check({ force: true })
      await page.getByLabel(/Monthly rent|Asking price/).fill('415,000')
      await page.getByLabel('Title').fill(`Updated home by the creek ${stamp}`)
      await page.getByLabel('Description').fill('A well kept home. Open house by appointment.')
      await page.getByLabel('Name', { exact: true }).fill('Poster Tester')
      await page.getByLabel('Phone').fill('(916) 555-0142')
      await page.getByLabel('Email').fill('')
      await page.getByRole('button', { name: 'Post listing' }).click()
      await page.waitForURL(/edit\?created=1/)
      t.check('a second listing at an existing home adds no home row', (await countRows('properties')) === before)
      const attached = ctx.sql(`select count(*) from listings.listings l join listings.properties p on p.id=l.property_id where p.address_slug='${sample.address_slug}' and l.posted_by=(select id from auth.users where email='${email}')`)
      t.check('the listing is attached to the sample home', attached === '1', sample.address_slug)
      const sampleHome = await ctx.fetchPage(`/ca/citrus-heights/${sample.address_slug}`)
      t.check('the sample home page shows the new sale listing', sampleHome.html.includes('$415,000') && sampleHome.html.includes(`Updated home by the creek ${stamp}`))
      const still = await ctx.dataApi(`sitemap_properties?address_slug=eq.${sample.address_slug}&select=address_slug,is_sample`)
      t.check('a sample home keeps its row in sitemap_properties', still.body?.length === 1 && still.body[0].is_sample === true, JSON.stringify(still))
      const bare = (await ctx.freeHomes()).at(-1)
      const bareRow = await ctx.dataApi(`sitemap_properties?address_slug=eq.${bare.address_slug}&select=address_slug,has_listing`)
      t.check('a sample home with no listing keeps its row in sitemap_properties', bareRow.body?.length === 1 && bareRow.body[0].has_listing === false, JSON.stringify(bareRow))
    })

    const apiVisible = async () => (await ctx.dataApi(`public_listings?short_id=eq.${shortId}&select=short_id`)).body.length
    const pageHas = async () => (await ctx.fetchPage(publicPath)).html.includes('$2,450')
    const landingHas = async () => (await ctx.fetchPage(landingPath)).html.includes(street)
    const row = () => page.locator('li.ls-listing-row', { has: page.getByRole('heading', { name: street }) })

    await t.step('pause, resume, renew, close', async () => {
      await page.goto(`${ctx.base}/account/listings`)
      await row().getByRole('button', { name: 'Pause' }).click()
      await page.getByText('Paused. It is hidden').waitFor()
      t.check('pause: the status pill says Paused', await row().getByText('Paused', { exact: true }).isVisible())
      t.check('pause: gone from the Data API (anonymous)', (await apiVisible()) === 0)
      t.check('pause: gone from the public page', !(await pageHas()))
      t.check('pause: gone from the landing page', !(await landingHas()))
      await row().getByRole('button', { name: 'Resume' }).click()
      await page.getByText('Resumed. Your listing').waitFor()
      t.check('resume: back in the Data API', (await apiVisible()) === 1)
      t.check('resume: back on the public page', await pageHas())
      t.check('resume: back on the landing page', await landingHas())
      ctx.sql(`update listings.listings set expires_at = now() + interval '5 days' where short_id='${shortId}'`)
      await page.goto(`${ctx.base}/account/listings`)
      await row().getByRole('button', { name: 'Renew' }).click()
      await page.getByText('Renewed. Your listing').waitFor()
      const days = Number(ctx.sql(`select extract(epoch from (expires_at - now()))/86400 from listings.listings where short_id='${shortId}'`))
      t.check('renew: the expiry is about 60 days out', days > 59 && days <= 60.01, `${days.toFixed(2)} days`)
      await row().getByRole('button', { name: 'Close' }).click()
      await page.getByText('Closed. It is no longer').waitFor()
      t.check('close: gone from the Data API', (await apiVisible()) === 0)
      t.check('close: gone from the public page', !(await pageHas()))
      t.check('close: status closed in the database', ctx.sql(`select status from listings.listings where short_id='${shortId}'`) === 'closed')
    })

    await t.step('the home after its listing is closed', async () => {
      const closed = await ctx.fetchPage(publicPath)
      t.check('the home page still answers 200', closed.status === 200, `got ${closed.status}`)
      const robots = metaValues(closed.html, 'robots').join(', ')
      t.check('the home page now carries "noindex, follow"', robots === 'noindex, follow', `robots meta "${robots}"`)
      t.check('the home page shows no listing', !visibleText(closed.html).includes(title))
      const city = await ctx.fetchPage('/ca/citrus-heights')
      t.check("the home is absent from the city page's directory of homes", !city.html.includes(street) && !city.html.includes(slug), 'found on the city page')
      const view = await ctx.dataApi(`sitemap_properties?address_slug=eq.${slug}&select=address_slug`)
      t.check('the home has no row in sitemap_properties (publishable key)', view.status === 200 && view.body.length === 0, JSON.stringify(view))
      const file = await ctx.fetchPage('/sitemaps/listings-1.xml')
      t.check('right after the close the sitemap no longer lists the home', [200, 404].includes(file.status) && !file.html.includes(publicPath), `status ${file.status}`)
    })

    await t.step('edit saves', async () => {
      await page.goto(`${ctx.base}/account/listings/${listingId}/edit`)
      await page.getByLabel('Title').fill(`${title}, edited`)
      await page.getByRole('button', { name: 'Save changes' }).click()
      await page.getByText('Saved', { exact: true }).waitFor()
      t.check('an edit saves', ctx.sql(`select title from listings.listings where short_id='${shortId}'`) === `${title}, edited`)
    })

    t.check('no console errors, warnings or failed requests in the posting browser', problems.length === 0, [...new Set(problems)].join(' | '))
    await context.close()
  },
}

// A post the database refuses must not leave the new home behind (discardHome).
export const postRefusedNoHome = {
  name: 'post-refused-no-home',
  phase: 'A',
  proves: 'a member with 10 active listings who posts at a new address is refused with the 10-listing message, and no home row is left behind: the number of homes is unchanged and none is created by that member',
  async run(ctx, t) {
    const user = await ctx.newUser('post-refused')
    const home = await ctx.pickFreeHome()
    await insertListings(ctx, Array.from({ length: 10 }, (_, index) => ({ property_id: home.id, posted_by: user.id, title: `Cap filler ${index} ${randomId(4)}` })))
    const countHomes = async () => {
      const { count, error } = await ctx.db.from('properties').select('id', { count: 'exact', head: true })
      if (error) throw new Error(error.message)
      return count
    }
    const street = `${10000 + Math.floor(Math.random() * 89999)} Zzyzx Test Road`
    const before = await countHomes()
    const { page, context, problems } = await ctx.launch()

    await t.step('post a valid rental at an invented address', async () => {
      await ctx.signIn(page, user.email, user.password, '/account/listings/new')
      await page.waitForURL('**/account/listings/new')
      await page.getByLabel('Street address').fill(street)
      await page.getByLabel('ZIP code').fill('95610')
      await page.getByLabel(/Monthly rent|Asking price/).fill('2100')
      await page.getByLabel('Title').fill(`Refused post ${randomId(5)}`)
      await page.getByLabel('Description').fill('A listing that the 10-listing rule refuses.')
      await page.getByLabel('Name', { exact: true }).fill('Poster Tester')
      await page.getByLabel('Email').fill(user.email)
      await page.getByRole('button', { name: 'Post listing' }).click()
      await page.getByText(/You have 10 active listings/).first().waitFor({ timeout: 20000 })
      t.check('the form shows the 10-listing message', (await page.getByText(/You have 10 active listings/).count()) >= 1)
      t.check('the browser stays on the form', /\/account\/listings\/new/.test(page.url()), page.url())
    })

    await t.step('no home is left behind', async () => {
      t.check('the number of homes is the same as before', (await countHomes()) === before, `before ${before}, after ${await countHomes()}`)
      const mine = await ctx.db.from('properties').select('id,address_line').eq('created_by', user.id)
      t.check('no home was created by the member', !mine.error && (mine.data ?? []).length === 0, JSON.stringify(mine))
      t.check('the member still has exactly the 10 listings', ctx.sql(`select count(*) from listings.listings where posted_by='${user.id}'`) === '10')
    })
    t.check('no console errors or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
    await context.close()
  },
}
