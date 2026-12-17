// publish: one-action publishing of rentals already managed in Isotara.
import { SECOND_PASS_MS } from '../../../lib/listings/revalidate.ts'
import { SCREENS, holdTableLock } from '../harness.mjs'

export default {
  name: 'publish',
  phase: 'A',
  proves: 'a managed rental publishes in one action; publishing again leaves one listing; unpublish closes it and publish re-activates the same row; another user sees no managed rentals and a forged publish creates nothing',
  async run(ctx, t) {
    const removeIsotaraListings = async () => {
      const rows = await ctx.db.from('listings').select('id').eq('source', 'isotara')
      const ids = (rows.data ?? []).map((row) => row.id)
      if (ids.length) {
        await ctx.db.from('listing_contacts').delete().in('listing_id', ids)
        await ctx.db.from('listings').delete().in('id', ids)
      }
    }
    // Repeatable: start with nothing published, and leave nothing behind.
    await removeIsotaraListings()
    ctx.onCleanup(removeIsotaraListings)

    const refs = ['isotara-demo-1', 'isotara-demo-2']
    const listingsFor = (ref) => Number(ctx.sql(`select count(*) from listings.listings where source='isotara' and source_ref='${ref}'`))
    const total = () => Number(ctx.sql('select count(*) from listings.listings'))
    const rentalsOfOwner = await ctx.db.from('managed_rentals').select('source_ref,address_line,unit_label,monthly_rent_cents').in('source_ref', refs)
    t.check('the two seeded managed rentals exist for the owner', rentalsOfOwner.data?.length === 2, JSON.stringify(rentalsOfOwner))

    const owner = await ctx.launch()
    const { page } = owner
    const row = (street) => page.locator('li.ls-listing-row', { has: page.getByRole('heading', { name: street }) })
    let captured = null
    const prefetches = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/1-demo-lane-a')) prefetches.push(`${request.method()} ${request.url()}`)
    })
    let firstId
    let shortId
    const publicPage = () => ctx.fetchPage('/ca/citrus-heights/1-demo-lane-a')

    await t.step('the owner publishes one rental', async () => {
      await ctx.signIn(page, 'owner@example.test', 'listings-dev-1', '/account/isotara')
      await page.waitForURL('**/account/isotara')
      const headings = await page.locator('li.ls-listing-row h2').allInnerTexts()
      t.check('the page lists the two seeded managed rentals', headings.join('|') === '1 Demo Lane A|1 Demo Lane B', headings.join(' | '))
      t.check('each rental has one Publish button', (await page.getByRole('button', { name: /^Publish/ }).count()) === 2)
      await page.screenshot({ path: `${SCREENS}/publish-before-1440.png`, fullPage: true }).catch(() => {})

      // A second, stale tab that still shows the Publish button.
      owner.stale = await owner.context.newPage()
      await owner.stale.goto(`${ctx.base}/account/isotara`)

      page.on('request', (request) => {
        if (request.method() === 'POST' && request.headers()['next-action'] && !captured) {
          captured = { url: request.url(), headers: request.headers(), body: request.postDataBuffer() }
        }
      })
      await row('1 Demo Lane A').getByRole('button', { name: /^Publish/ }).click()
      await page.getByText('Published. Your rental is public now.').waitFor()
      t.check('one click creates exactly one listing', listingsFor(refs[0]) === 1)
      const listing = ctx.sql(`select l.id||'|'||l.status||'|'||l.kind||'|'||l.price_cents||'|'||l.title||'|'||p.address_slug||'|'||l.source from listings.listings l join listings.properties p on p.id=l.property_id where l.source_ref='${refs[0]}'`).split('|')
      t.check('the listing is an active Isotara rental at the rental price ($2,100)', listing[1] === 'active' && listing[2] === 'rent' && listing[3] === '210000' && listing[6] === 'isotara', listing.join(' | '))
      t.check('its title is generated from known facts', /rental at 1 Demo Lane A$/.test(listing[4]), listing[4])
      t.check('its home slug matches the rental address', listing[5] === '1-demo-lane-a', listing[5])
      firstId = listing[0]
      t.check('a contact row exists for the poster', ctx.sql(`select count(*) from listings.listing_contacts where listing_id='${firstId}'`) === '1')
      t.check('the row now shows "Published · View" and Unpublish', (await row('1 Demo Lane A').getByRole('link', { name: /Published · View/ }).count()) === 1 && (await row('1 Demo Lane A').getByRole('button', { name: 'Unpublish' }).count()) === 1)
      t.check('the other rental still offers Publish', (await row('1 Demo Lane B').getByRole('button', { name: /^Publish/ }).count()) === 1)
      const home = await publicPage()
      t.check('the public home page shows the rental listing and the monthly rent', home.status === 200 && home.html.includes('2 bedroom rental at 1 Demo Lane A') && home.html.includes('$2,100/mo'), `status ${home.status}`)
      shortId = ctx.sql(`select short_id from listings.listings where source_ref='${refs[0]}'`)
      t.check('the listing is in the public Data API', (await ctx.dataApi(`public_listings?short_id=eq.${shortId}&select=short_id`)).body.length === 1)
    })

    const replayHeaders = () => ({ 'next-action': captured.headers['next-action'], 'content-type': captured.headers['content-type'], 'next-router-state-tree': captured.headers['next-router-state-tree'] ?? '' })

    await t.step('publishing again', async () => {
      await owner.stale.getByRole('button', { name: /^Publish/ }).first().click()
      await owner.stale.waitForURL(/isotara\?/)
      t.check('publishing again from a stale tab leaves exactly one listing for that source_ref', listingsFor(refs[0]) === 1)
      t.check('the replayed request has been captured', captured !== null)
      const replay = await owner.context.request.post(captured.url, { headers: replayHeaders(), data: captured.body, maxRedirects: 0 }).catch((error) => ({ status: () => `error ${error.message}` }))
      t.check('re-submitting the same POST leaves exactly one listing', listingsFor(refs[0]) === 1, `replay status ${replay.status()}`)
      await owner.stale.close()
    })

    await t.step('unpublish, then publish again', async () => {
      await page.goto(`${ctx.base}/account/isotara`)
      await row('1 Demo Lane A').getByRole('button', { name: 'Unpublish' }).click()
      await page.getByText('Unpublished. The rental is no longer public.').waitFor()
      t.check('unpublish closes the listing', ctx.sql(`select status from listings.listings where source_ref='${refs[0]}'`) === 'closed')
      t.check('the closed listing is gone from the Data API', (await ctx.dataApi(`public_listings?short_id=eq.${shortId}&select=short_id`)).body.length === 0)
      t.check('the closed listing is gone from the public page', !(await publicPage()).html.includes('2 bedroom rental at 1 Demo Lane A'))
      t.check('the row offers Publish again', (await row('1 Demo Lane A').getByRole('button', { name: /^Publish/ }).count()) === 1)
      await row('1 Demo Lane A').getByRole('button', { name: /^Publish/ }).click()
      await page.getByText('Published. Your rental is public now.').waitFor()
      t.check('the re-published listing is in the Data API again', (await ctx.dataApi(`public_listings?short_id=eq.${shortId}&select=short_id`)).body.length === 1)
      t.check('publish again re-activates the same row (same id)', listingsFor(refs[0]) === 1 && ctx.sql(`select id||'|'||status from listings.listings where source_ref='${refs[0]}'`) === `${firstId}|active`)
      await row('1 Demo Lane A').getByRole('button', { name: 'Unpublish' }).click()
      await page.getByText('Unpublished.').waitFor()
    })

    // Next.js stamps a cached page when it is stored, so a page whose regeneration is running
    // while the listing is closed is stored afterwards with the old state and counts as fresh.
    // The second refresh pass (lib/listings/revalidate.ts) has to expire it. The step makes that
    // happen on purpose: it holds back one of the page's reads (the sale history) with a table
    // lock, so the regeneration has read the listing and is still running during the unpublish.
    await t.step('unpublish while the public page is being regenerated', async () => {
      const text = '2 bedroom rental at 1 Demo Lane A'
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      await row('1 Demo Lane A').getByRole('button', { name: /^Publish/ }).click()
      await page.getByText('Published. Your rental is public now.').waitFor()
      t.check('published once more: the public page shows the listing', (await publicPage()).html.includes(text))
      t.check('the account page does not prefetch the public page', (await row('1 Demo Lane A').getByRole('link', { name: /Published · View/ }).count()) === 1 && prefetches.length === 0, prefetches.join(' | '))
      // Replaying the publish expires the cached page without anybody reading it. Then wait until
      // every second pass scheduled so far has run, so that only the unpublish's own pass is left.
      await owner.context.request.post(captured.url, { headers: replayHeaders(), data: captured.body, maxRedirects: 0 }).catch(() => {})
      await wait(SECOND_PASS_MS + 700)
      await page.goto(`${ctx.base}/account/isotara`)

      const lock = holdTableLock(ctx.dbUrl, 'listings.property_sales')
      ctx.onCleanup(() => lock.release())
      await lock.ready
      const during = publicPage() // starts the regeneration; it reads the listing, then waits for the lock
      await wait(400)
      await row('1 Demo Lane A').getByRole('button', { name: 'Unpublish' }).click()
      await page.getByText('Unpublished.').waitFor()
      const closedAt = Date.now()
      t.check('the listing is closed in the database', ctx.sql(`select status from listings.listings where source_ref='${refs[0]}'`) === 'closed')
      await lock.release()
      await during
      t.check('the race is reproduced: the copy stored during the unpublish still shows the listing', (await publicPage()).html.includes(text))
      await wait(Math.max(0, closedAt + SECOND_PASS_MS + 1500 - Date.now()))
      t.check('the second refresh pass expires that copy: the closed listing is gone from the public page', !(await publicPage()).html.includes(text))
      t.check('and it stays gone', !(await publicPage()).html.includes(text))
    })

    await t.step('another user', async () => {
      const closedBefore = total()
      const other = await ctx.newUser('renter')
      const second = await ctx.launch()
      await ctx.signIn(second.page, other.email, other.password, '/account/isotara')
      await second.page.waitForURL('**/account/isotara')
      t.check('another user sees no managed rentals', (await second.page.locator('li.ls-listing-row').count()) === 0 && (await second.page.getByText('No managed rentals yet').isVisible()))
      await second.page.screenshot({ path: `${SCREENS}/publish-empty-1440.png`, fullPage: true }).catch(() => {})
      const edit = await second.context.request.get(`${ctx.base}/account/listings/${firstId}/edit`)
      t.check("another user cannot open the owner's edit page (404)", edit.status() === 404, `status ${edit.status()}`)
      const forged = await second.context.request.post(captured.url, { headers: replayHeaders(), data: captured.body, maxRedirects: 0 })
      const redirect = forged.headers()['x-action-redirect'] ?? ''
      t.check('a forged publish by another user creates nothing', total() === closedBefore && ctx.sql(`select count(*) from listings.listings where posted_by='${other.id}'`) === '0', `status ${forged.status()}; redirect ${redirect || '(none)'}`)
      t.check('the forged request is answered with the not-found notice', /error=notfound/.test(redirect), redirect || (await forged.text()).slice(0, 120))
      t.check("the owner's listing is untouched by the forgery", ctx.sql(`select status from listings.listings where source_ref='${refs[0]}'`) === 'closed')
      t.check('the other user has no console problems', second.problems.length === 0, [...new Set(second.problems)].join(' | '))
    })

    t.check('the owner has no console errors, warnings or failed requests', owner.problems.length === 0, [...new Set(owner.problems)].join(' | '))
  },
}
