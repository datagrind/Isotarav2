// jsonld: every JSON-LD block of every page in the ssr list.
import { jsonLdScripts } from '../lib/html.mjs'
import { checkJsonLd } from '../lib/jsonld.mjs'
import { pageSpecs } from '../pages.mjs'

export default {
  name: 'jsonld',
  phase: 'A',
  proves: 'every JSON-LD block parses, uses schema.org types with their required properties, has only absolute on-site URLs, no empty values and no contact details; each page type has the expected types',
  async run(ctx, t) {
    const specs = await pageSpecs(ctx)
    for (const spec of specs.filter((item) => item.status === 200)) {
      console.log(`\n  ${spec.path}`)
      const page = await ctx.cachedPage(spec.path)
      const blocks = jsonLdScripts(page.html)
      if (blocks.length === 0 && spec.minJsonLd === 0) {
        t.note(`${spec.path}: no JSON-LD, and this page is listed in PAGES_WITHOUT_JSON_LD`)
        continue
      }
      t.results_(
        checkJsonLd(blocks, {
          siteUrl: ctx.siteUrl,
          imageOrigins: [ctx.supabaseUrl],
          requireTypes: spec.jsonld?.requireTypes,
          forbidTypes: spec.jsonld?.forbidTypes,
        }),
        `${spec.path}: `,
      )
    }
  },
}
