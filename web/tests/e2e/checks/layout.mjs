// layout: no horizontal overflow at four widths, a clean console, and touch targets of 44 px on a
// phone, on every kind of page.
import { insertListings } from '../data.mjs'
import { SCREENS, horizontalOverflow, randomId, smallTouchTargets } from '../harness.mjs'
import { publicListings } from '../pages.mjs'

const WIDTHS = [1440, 768, 390, 360]

export default {
  name: 'layout',
  phase: 'A',
  proves: 'no page overflows horizontally at 1440, 768, 390 and 360 px, none logs console errors, failed same-origin requests or hydration warnings, and on a 390 px touch screen every control is at least 44 x 44 px',
  async run(ctx, t) {
    const listings = await publicListings(ctx)
    const rent = listings.find((row) => row.short_id === 'seedr001')
    const home = (await ctx.freeHomes()).at(-2)
    const propertyPath = `/${rent.state.toLowerCase()}/${rent.city_slug}/${rent.address_slug}`

    // A signed-in user with a claim, so the account home and the owner's editor have something to show.
    const user = await ctx.newUser('layout')
    const claim = await user.client.from('owner_claims').insert({ property_id: home.id, user_id: user.id }).select('id')
    t.check('a test claim was created for the owner editor page', !claim.error, JSON.stringify(claim.error))
    // A closed listing of that user, so the edit page has something to show and no public page changes.
    const [own] = await insertListings(ctx, [{ property_id: home.id, posted_by: user.id, status: 'closed', title: `Layout listing ${randomId(4)}`, beds: 2, baths: 1 }])

    const pages = [
      ['home', '/', false],
      ['city', '/ca/citrus-heights', false],
      ['landing', '/ca/citrus-heights/rentals/2-bedroom/under-2000', false],
      ['landing-empty', '/ca/citrus-heights/rentals/studio/under-1500', false],
      ['landing-sale', '/ca/citrus-heights/homes-for-sale', false],
      ['search', '/search?kind=rent&beds=2', false],
      ['property', propertyPath, false],
      ['share', '/l/seedr001', false],
      ['post', '/post', false],
      ['sign-in', '/sign-in', false],
      ['sign-up', '/sign-up', false],
      ['styleguide', '/styleguide', false],
      ['claim', `/claim/${home.id}`, false],
      ['account', '/account', true],
      ['owner-editor', `/account/homes/${home.id}`, true],
      ['new-listing', '/account/listings/new', true],
      ['listings', '/account/listings', true],
      ['edit-listing', `/account/listings/${own.id}/edit`, true],
      ['isotara', '/account/isotara', true],
    ]

    const { page, problems } = await ctx.launch()
    let signedIn = false
    for (const [name, path, needsSignIn] of pages) {
      if (needsSignIn && !signedIn) {
        await ctx.signIn(page, user.email, user.password, '/account')
        await page.waitForURL('**/account')
        signedIn = true
      }
      const overflowAt = []
      const issues = []
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width > 700 ? 900 : 844 })
        const before = problems.length
        const response = await page.goto(`${ctx.base}${path}`, { waitUntil: 'load' })
        await page.waitForTimeout(350)
        if (response.status() !== 200) issues.push(`${width}px: status ${response.status()}`)
        const wide = await horizontalOverflow(page)
        if (wide > 0) overflowAt.push(`${width}px (+${wide})`)
        issues.push(...problems.slice(before).map((problem) => `${width}px: ${problem}`))
        if (width === 1440 || width === 390) await page.screenshot({ path: `${SCREENS}/${name}-${width}.png`, fullPage: true })
      }
      t.check(`${name} (${path}): no horizontal overflow at ${WIDTHS.join(', ')} px`, overflowAt.length === 0, overflowAt.join(', '))
      t.check(`${name} (${path}): status 200, no console errors, failed requests or hydration warnings`, issues.length === 0, [...new Set(issues)].join(' | '))
    }

    // The same pages on a phone with a touch screen (`pointer: coarse`). The style guide is a
    // developer page and is left out.
    const { browser } = await ctx.launch()
    const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await touch.newPage()
    signedIn = false
    for (const [name, path, needsSignIn] of pages.filter(([pageName]) => pageName !== 'styleguide')) {
      if (needsSignIn && !signedIn) {
        await ctx.signIn(phone, user.email, user.password, '/account')
        await phone.waitForURL('**/account')
        signedIn = true
      }
      await phone.goto(`${ctx.base}${path}`, { waitUntil: 'load' })
      await phone.waitForTimeout(250)
      const small = await smallTouchTargets(phone)
      t.check(`${name} (${path}): every control is at least 44 x 44 px on a 390 px touch screen`, small.length === 0, small.join(' | '))
      if (name === 'home') {
        const overlap = await phone.evaluate(() => {
          const controls = document.querySelector('.nh-controls')?.getBoundingClientRect()
          const search = document.querySelector('.ls-hero-search')?.getBoundingClientRect()
          return controls && search ? controls.top < search.bottom && controls.bottom > search.top && controls.left < search.right && controls.right > search.left : null
        })
        t.check('home: the banner controls do not cover the search form on a phone', overlap === false, `overlap ${overlap}`)
        await phone.screenshot({ path: `${SCREENS}/home-390-touch.png`, fullPage: false })
      }
    }
  },
}
