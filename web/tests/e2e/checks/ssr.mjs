// ssr: one page of every public type, fetched as raw HTML with no JavaScript.
import { checkPageHtml } from '../lib/page.mjs'
import { notFoundPaths, pageSpecs, publicListings } from '../pages.mjs'

export default {
  name: 'ssr',
  phase: 'A',
  proves: 'every public page type is server-rendered with its content, canonical, Open Graph, JSON-LD and robots tags; unknown pages are 404; no contact detail is in any HTML',
  async run(ctx, t) {
    const specs = await pageSpecs(ctx)

    // Contact details the pages must never show: every row of listing_contacts, read with the service role.
    const contacts = await ctx.db.from('listing_contacts').select('name,email,phone')
    if (contacts.error) throw new Error(contacts.error.message)
    const secrets = [...new Set(contacts.data.flatMap((row) => [row.email, row.phone]).filter(Boolean))]
    t.check(`the database holds contact details to look for (${secrets.length} distinct)`, secrets.length >= 2, `found ${secrets.join(', ')}`)

    for (const spec of specs) {
      console.log(`\n  ${spec.path}`)
      const page = await ctx.cachedPage(spec.path)
      t.check(`${spec.path}: status ${spec.status}${spec.note ? ` (${spec.note})` : ''}`, page.status === spec.status, `got ${page.status}`)
      if (spec.status !== 200) continue
      t.results_(
        checkPageHtml(page.html, {
          h1: spec.h1,
          canonical: spec.canonical,
          ogUrl: spec.ogUrl,
          noindex: spec.noindex,
          verificationToken: ctx.verificationToken,
          minJsonLd: spec.minJsonLd,
          contains: spec.contains,
          notContains: secrets,
        }),
        `${spec.path}: `,
      )
      if (spec.cards !== undefined) {
        const cards = (page.html.match(/class="card pr-tile"/g) ?? []).length
        t.check(`${spec.path}: shows ${spec.cards} listing card(s), as the database says`, cards === spec.cards, `${cards} cards in the HTML`)
      }
      if (spec.sales !== undefined) {
        const rows = (page.html.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr\b/g) ?? []).length
        t.check(`${spec.path}: sale-history table has ${spec.sales} row(s)`, spec.sales === 0 ? /No sales on record/.test(page.html) : rows === spec.sales, `${rows} rows`)
      }
    }

    console.log('\n  not found')
    for (const [path, why] of notFoundPaths()) {
      const page = await ctx.cachedPage(path)
      t.check(`${path}: 404 (${why})`, page.status === 404, `got ${page.status}`)
    }

    // Paused and expired listings appear on no page.
    console.log('\n  hidden listings')
    const hidden = await ctx.db.from('listings').select('short_id,title,status,expires_at').in('short_id', ['seedp008', 'seedx009'])
    if (hidden.error) throw new Error(hidden.error.message)
    t.check('both hidden seed listings exist (one paused, one expired)', hidden.data.length === 2, JSON.stringify(hidden.data))
    const live = await publicListings(ctx)
    t.check('neither hidden listing is in the public view', !live.some((row) => ['seedp008', 'seedx009'].includes(row.short_id)))
    const pagesToScan = [...specs.filter((spec) => spec.status === 200).map((spec) => spec.path), '/ca/citrus-heights/rentals/under-2500', '/ca/citrus-heights/rentals/2-bedroom', '/ca/citrus-heights/7633-thistledown-loop-unit-b', '/ca/citrus-heights/7641-thistledown-loop']
    for (const path of pagesToScan) {
      const { html, status } = await ctx.cachedPage(path)
      for (const row of hidden.data) {
        t.check(`${path}: does not show "${row.title}" (${row.short_id})`, !html.includes(row.title) && !html.includes(row.short_id), `status ${status}`)
      }
    }
  },
}
