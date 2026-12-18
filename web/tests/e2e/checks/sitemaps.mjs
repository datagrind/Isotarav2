// sitemaps: robots.txt and the sitemaps, phase A (sample homes are not indexed).
import { checkRobotsTxt } from '../lib/robots.mjs'
import { auditSitemaps, pathOf, propertyPathOf } from '../sitemap-audit.mjs'
import { pageSpecs } from '../pages.mjs'

export default {
  name: 'sitemaps',
  phase: 'A',
  proves: 'robots.txt rules; sitemap index and every child validate against the sitemaps.org XSD; every listed URL is absolute, unique, 200 and self-canonical; sample homes and zero-result pages are not listed',
  async run(ctx, t) {
    const robots = await ctx.fetchPage('/robots.txt')
    t.check('/robots.txt answers 200', robots.status === 200, `got ${robots.status}`)
    t.check('/robots.txt is plain text', /text\/plain/.test(robots.headers.get('content-type') ?? ''), robots.headers.get('content-type'))
    t.results_(checkRobotsTxt(robots.html, { siteUrl: ctx.siteUrl }), '/robots.txt: ')

    const { files, locs } = await auditSitemaps(ctx, t)
    const names = files.map((file) => file.name)
    t.check('the index lists static.xml', names.includes('static.xml'), names.join(', '))

    // Phase A: sample homes are not indexed, so none is listed and no property file exists for them.
    const sample = await ctx.db.from('sitemap_properties').select('state,city_slug,address_slug,is_sample,has_listing')
    if (sample.error) throw new Error(sample.error.message)
    const samplePaths = new Set(sample.data.filter((row) => row.is_sample).map(propertyPathOf))
    const listedSample = locs.map(pathOf).filter((path) => samplePaths.has(path))
    t.check('no sample home is in any sitemap', listedSample.length === 0, listedSample.join(', '))
    const nonSample = sample.data.filter((row) => !row.is_sample)
    t.check(
      'property sitemap files exist only if a non-sample home needs one',
      names.some((name) => /^(listings|properties)-/.test(name)) === (nonSample.length > 0),
      `files: ${names.join(', ')}; non-sample homes in the view: ${nonSample.length}`,
    )

    // Zero-result landing pages and other excluded pages are absent.
    const specs = await pageSpecs(ctx)
    const zero = specs.find((spec) => spec.id === 'landing-zero')
    t.check(`the zero-result landing page ${zero.path} is not listed`, !locs.map(pathOf).includes(zero.path))
    t.check('the zero-result landing page really has no listings (database)', zero.expectedMatches === 0, `${zero.expectedMatches}`)
    const landing = locs.map(pathOf).filter((path) => /\/(rentals|homes-for-sale)/.test(path))
    t.check('landing.xml lists the root pages that have listings', landing.some((path) => path.endsWith('/rentals')) && landing.some((path) => path.endsWith('/homes-for-sale')), landing.join(', '))
    const listedPaths = locs.map((loc) => (pathOf(loc) === '' ? '/' : pathOf(loc)))
    t.check('the static pages are listed (home, /post, /data-sources)', ['/', '/post', '/data-sources'].every((path) => listedPaths.includes(path)), locs.join(', '))
    // A city page is listed only when the city has an indexable home; sample homes do not count in phase A.
    const cityRows = await ctx.db.from('public_cities').select('state,city_slug,indexable_count,sample_indexable_count')
    if (cityRows.error) throw new Error(cityRows.error.message)
    const cityPaths = cityRows.data.map((row) => ({ path: `/${row.state.toLowerCase()}/${row.city_slug}`, indexable: row.indexable_count + (ctx.indexSample ? row.sample_indexable_count : 0) > 0 }))
    const wrong = cityPaths.filter((city) => city.indexable !== listedPaths.includes(city.path)).map((city) => city.path)
    t.check(`a city page is listed exactly when the city has an indexable home (${cityPaths.length} cities with homes)`, wrong.length === 0, wrong.join(', '))

    // Unknown names and out-of-range chunks
    for (const name of ['nope.xml', 'static.xml.gz', 'listings-0.xml', 'listings-99.xml', 'properties-99.xml', 'landing.txt']) {
      const page = await ctx.fetchPage(`/sitemaps/${name}`)
      t.check(`/sitemaps/${name} answers 404`, page.status === 404, `got ${page.status}`)
    }
  },
}
