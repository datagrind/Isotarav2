// sitemaps-indexed: phase B, sample homes are indexable and listed.
import { auditSitemaps, pathOf, propertyPathOf } from '../sitemap-audit.mjs'
import { insertListings } from '../data.mjs'
import { randomId } from '../harness.mjs'

export default {
  name: 'sitemaps-indexed',
  phase: 'B',
  proves: 'with sample indexing on, listings-1.xml and properties-1.xml validate and together list every row of sitemap_properties exactly once (homes with a public listing in the first); a user-added home with only a closed listing is in no sitemap',
  async run(ctx, t) {
    // A home a user added while posting, whose only listing is closed: it must be in no sitemap file.
    const user = await ctx.newUser('sitemap')
    const slug = `${20000 + Math.floor(Math.random() * 79999)}-verifyclosed-court`
    const street = `${slug.split('-')[0]} Verifyclosed Court`
    const property = await ctx.db.from('properties').insert({ zip: '95610', state: 'CA', city: 'Citrus Heights', address_line: street, source: 'user', created_by: user.id }).select('id,address_slug').single()
    t.check('a user-added home was created', !property.error && property.data?.address_slug === slug, JSON.stringify(property))
    ctx.onCleanup(async () => {
      await ctx.db.from('properties').delete().eq('id', property.data.id)
    })
    await insertListings(ctx, [{ property_id: property.data.id, posted_by: user.id, status: 'closed', title: `Closed listing ${randomId(4)}`, beds: 2, baths: 1 }])
    const view = await ctx.db.from('sitemap_properties').select('id').eq('id', property.data.id)
    t.check('the view sitemap_properties has no row for that home (only a closed listing)', view.data?.length === 0, JSON.stringify(view))

    const { files, locs } = await auditSitemaps(ctx, t)
    const names = files.map((file) => file.name)
    t.check('the index lists listings-1.xml and properties-1.xml', names.includes('listings-1.xml') && names.includes('properties-1.xml'), names.join(', '))
    t.check('the index lists static.xml and landing.xml', names.includes('static.xml') && names.includes('landing.xml'), names.join(', '))

    const rows = await ctx.db.from('sitemap_properties').select('state,city_slug,address_slug,is_sample,has_listing')
    if (rows.error) throw new Error(rows.error.message)
    const withListing = rows.data.filter((row) => row.has_listing).map(propertyPathOf).sort()
    const without = rows.data.filter((row) => !row.has_listing).map(propertyPathOf).sort()
    const listed = (name) => (files.find((file) => file.name === name)?.locs ?? []).map(pathOf).sort()
    t.check(`listings-1.xml holds exactly the ${withListing.length} homes with a public listing`, JSON.stringify(listed('listings-1.xml')) === JSON.stringify(withListing), `file ${listed('listings-1.xml').length} vs database ${withListing.length}`)
    t.check(`properties-1.xml holds exactly the ${without.length} other homes`, JSON.stringify(listed('properties-1.xml')) === JSON.stringify(without), `file ${listed('properties-1.xml').length} vs database ${without.length}`)
    const all = [...listed('listings-1.xml'), ...listed('properties-1.xml')]
    t.check(`every one of the ${rows.data.length} homes in sitemap_properties appears exactly once`, all.length === rows.data.length && new Set(all).size === rows.data.length, `${all.length} entries, ${new Set(all).size} distinct`)
    t.check('sample homes are listed (sample indexing is on)', rows.data.some((row) => row.is_sample) && rows.data.filter((row) => row.is_sample).every((row) => all.includes(propertyPathOf(row))))
    t.check('the closed-listing user home is in no sitemap file', !locs.map(pathOf).some((path) => path.endsWith(`/${slug}`)), slug)
    t.check('the audit above read more than 20 URLs (it asserts for each one that the page is not noindex)', locs.length > 20, `${locs.length} URLs`)
  },
}
