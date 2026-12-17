// hardening: the things a hostile or broken client tries. Malformed URLs, a forged address in
// X-Forwarded-For against the contact limit, and markup typed into a listing.
import { insertListings } from '../data.mjs'
import { randomId } from '../harness.mjs'
import { jsonLdScripts, metaValues, titleText } from '../lib/html.mjs'

const SCRIPT = '<script>alert(1)</script>'
const IMG = '"><img src=x onerror=alert(2)>'
const CLOSER = '</script><script>alert(3)</script>'

export default {
  name: 'hardening',
  phase: 'A',
  proves: 'a path with malformed percent-encoding is answered 400, never 500; the contact limit counts by the address the proxy reports, whatever the client claims; markup typed into a listing is shown as text in the page, its head and its structured data',
  async run(ctx, t) {
    await t.step('malformed and odd URLs', async () => {
      const malformed = ['/l/%E0%A4%A', '/ca/citrus-heights/%E0%A4%A', '/ca/citrus-heights/rentals/%E0%A4%A', '/sitemaps/%E0%A4%A', '/account/%E0%A4%A', '/claim/%FF', '/%']
      for (const path of malformed) {
        const response = await ctx.fetchPage(path)
        t.check(`${path} is answered 400`, response.status === 400, `got ${response.status}: ${response.html.slice(0, 60)}`)
      }
      // Well-formed but unknown: the ordinary not-found page, not the 400.
      for (const path of ['/l/100%25', '/ca/citrus-heights/caf%C3%A9', '/ca/citrus-heights/a%20b']) {
        const response = await ctx.fetchPage(path)
        t.check(`${path} is an ordinary 404`, response.status === 404, `got ${response.status}`)
      }
      const search = await ctx.fetchPage('/search?q=%E0%A4%A')
      t.check('a malformed query string does not break /search', search.status === 200, `got ${search.status}`)
    })

    await t.step('the contact limit and X-Forwarded-For', async () => {
      const { page, context } = await ctx.launch()
      let captured = null
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.headers()['next-action'] && !captured) {
          captured = { url: request.url(), headers: request.headers(), body: request.postDataBuffer() }
        }
      })
      await page.goto(`${ctx.base}/l/seedr001`, { waitUntil: 'load' })
      await page.getByRole('button', { name: 'Show contact' }).click()
      await page.locator('a[href^="mailto:"]').first().waitFor()
      const email = (await page.locator('a[href^="mailto:"]').first().getAttribute('href')).replace('mailto:', '')
      t.check('"Show contact" works in the browser and the request was captured', captured !== null && email.includes('@'), email)

      // What a proxy in front of the app would send: whatever the client claimed, then the
      // address the proxy saw. Only the last entry may decide who is counted.
      const reveal = async (forwardedFor) => {
        const response = await context.request.post(captured.url, {
          headers: {
            'next-action': captured.headers['next-action'],
            'content-type': captured.headers['content-type'],
            'next-router-state-tree': captured.headers['next-router-state-tree'] ?? '',
            'x-forwarded-for': forwardedFor,
          },
          data: captured.body,
        })
        const body = await response.text()
        return body.includes(email) ? 'shown' : body.includes('a lot of contact details') ? 'refused' : `other (${response.status()})`
      }
      const octet = () => 1 + Math.floor(Math.random() * 250)
      const visitor = `198.51.100.${octet()}`
      const outcomes = []
      for (let index = 0; index < 12; index += 1) outcomes.push(await reveal(`${octet()}.${octet()}.${octet()}.${octet()}, ${visitor}`))
      t.check('one visitor gets 10 reveals in the window, however many addresses it claims', outcomes.slice(0, 10).every((outcome) => outcome === 'shown'), outcomes.join(' '))
      t.check('the 11th and 12th are refused although each claimed a new address', outcomes[10] === 'refused' && outcomes[11] === 'refused', outcomes.join(' '))
      const other = await reveal(`${visitor}, 203.0.113.${octet()}`)
      t.check('another visitor is still served, even when it claims the refused address', other === 'shown', other)
    })

    await t.step('markup typed into a listing', async () => {
      const user = await ctx.newUser('markup')
      const home = await ctx.pickFreeHome()
      const [listing] = await insertListings(ctx, [
        { property_id: home.id, posted_by: user.id, kind: 'rent', price_cents: 199_900, beds: 2, baths: 1, title: `${SCRIPT} ${IMG} ${randomId(4)}`, description: `${CLOSER} A plain second sentence.`, unit_label: '<b>B</b>' },
      ])
      const share = await ctx.fetchPage(`/l/${listing.short_id}`)
      t.check('the share page of the listing answers 200', share.status === 200, `got ${share.status}`)
      const html = share.html
      t.check('the title is in the page as text', html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
      t.check('no typed tag reaches the page as markup', !html.includes('<script>alert(') && !/<img[^>]+src=x/i.test(html) && !html.includes('<b>B</b>'))
      t.check('<title> and the share tags carry the text, escaped', titleText(html).includes(SCRIPT) && metaValues(html, 'og:title').some((value) => value.includes(SCRIPT)), titleText(html))
      const blocks = jsonLdScripts(html)
      const parsed = blocks.map((block) => {
        try {
          return JSON.parse(block)
        } catch {
          return null
        }
      })
      t.check('every structured-data block still parses', blocks.length > 0 && parsed.every(Boolean), `${blocks.length} blocks`)
      t.check('no structured-data block contains a literal "<"', blocks.every((block) => !block.includes('<')))
      t.check('the structured data holds the typed text as data', JSON.stringify(parsed).includes('alert(1)') && JSON.stringify(parsed).includes('alert(3)'))

      const results = await ctx.fetchPage(`/search?kind=rent&q=${encodeURIComponent(home.address_line)}`)
      t.check('/search lists the listing and carries none of the typed markup', results.status === 200 && results.html.includes(home.address_line) && !results.html.includes('<script>alert(') && !/<img[^>]+src=x/i.test(results.html) && !results.html.includes('<b>B</b>'), `status ${results.status}`)

      const { page, problems } = await ctx.launch()
      const dialogs = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })
      await page.goto(`${ctx.base}/l/${listing.short_id}`, { waitUntil: 'load' })
      await page.waitForTimeout(400)
      t.check('opening the page in a browser runs none of it', dialogs.length === 0 && (await page.locator('img[src="x"]').count()) === 0, dialogs.join(' | '))
      t.check('the browser reports no console errors on that page', problems.length === 0, [...new Set(problems)].join(' | '))
    })
  },
}
