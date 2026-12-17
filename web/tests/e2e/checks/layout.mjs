// layout: no horizontal overflow at four widths, and a clean console, on every kind of page.
import { SCREENS, horizontalOverflow } from '../harness.mjs'
import { publicListings } from '../pages.mjs'

const WIDTHS = [1440, 768, 390, 360]

export default {
  name: 'layout',
  phase: 'A',
  proves: 'no page overflows horizontally at 1440, 768, 390 and 360 px, and none logs console errors, failed same-origin requests or hydration warnings',
  async run(ctx, t) {
    const listings = await publicListings(ctx)
    const rent = listings.find((row) => row.short_id === 'seedr001')
    const home = (await ctx.freeHomes()).at(-2)
    const propertyPath = `/${rent.state.toLowerCase()}/${rent.city_slug}/${rent.address_slug}`

    // A signed-in user with a claim, so the account home and the owner's editor have something to show.
    const user = await ctx.newUser('layout')
    const claim = await user.client.from('owner_claims').insert({ property_id: home.id, user_id: user.id }).select('id')
    t.check('a test claim was created for the owner editor page', !claim.error, JSON.stringify(claim.error))

    const pages = [
      ['home', '/', false],
      ['city', '/ca/citrus-heights', false],
      ['landing', '/ca/citrus-heights/rentals/2-bedroom/under-2000', false],
      ['landing-empty', '/ca/citrus-heights/rentals/studio/under-1500', false],
      ['search', '/search?kind=rent&beds=2', false],
      ['property', propertyPath, false],
      ['share', '/l/seedr001', false],
      ['post', '/post', false],
      ['sign-in', '/sign-in', false],
      ['claim', `/claim/${home.id}`, false],
      ['account', '/account', true],
      ['owner-editor', `/account/homes/${home.id}`, true],
      ['new-listing', '/account/listings/new', true],
      ['listings', '/account/listings', true],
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
  },
}
