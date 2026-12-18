// The list of pages the `ssr` and `jsonld` checks fetch, with what each must hold. Everything
// that depends on data (addresses, prices, counts, sale rows) is read from the database at run
// time through the service role; only the seed's fixed short ids and text are written down here.

import { BED_BUCKETS, PAGE_SIZE, PRICE_BANDS } from '../../lib/listings/config.ts'
import { formatDate, formatMoney, formatPrice, formatStreet } from '../../lib/listings/format.ts'
import { residenceType } from '../../lib/listings/jsonld.ts'
import { addressStoreConfigured, getCityInfo } from '../../lib/listings/addresses/index.ts'

/**
 * Every indexable page carries at least one JSON-LD block. `/search` is the one page in the list
 * that is `noindex` and has none by design (docs/listings/ROUTE_MAP.md): search engines never
 * index it, so structured data there would describe nothing they keep.
 */
export const PAGES_WITHOUT_JSON_LD = ['/search?kind=rent']

const PAGE_ERROR = (result) => {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

/** The live (public) listings, the way an anonymous visitor's view sees them. */
export async function publicListings(ctx) {
  return PAGE_ERROR(await ctx.db.from('public_listings').select('*').order('published_at', { ascending: false }))
}

/** Does a public listing belong on a landing page? (the rule from lib/listings/landing.ts, restated) */
export function onLanding(listing, { kind, beds, maxPrice }) {
  if (listing.kind !== kind) return false
  if (beds) {
    if (listing.beds === null) return false
    const value = Number(listing.beds)
    if (beds.orMore ? value < beds.beds : value !== beds.beds) return false
  }
  if (maxPrice !== null && listing.price_cents > maxPrice * 100) return false
  return true
}

const paths = (home) => `/${home.state.toLowerCase()}/${home.city_slug}/${home.address_slug}`

/** Visible text a listing card carries. */
function cardText(listing) {
  return [formatStreet(listing), formatPrice(listing.price_cents, listing.kind)]
}

export async function pageSpecs(ctx) {
  const origin = ctx.siteUrl
  const [listings, markets] = await Promise.all([
    publicListings(ctx),
    ctx.db.from('markets').select('*').eq('active', true).then(PAGE_ERROR),
  ])
  const byShort = (shortId) => {
    const found = listings.find((listing) => listing.short_id === shortId)
    if (!found) throw new Error(`the seed listing ${shortId} is not public; run the import and seed first`)
    return found
  }
  const rent1 = byShort('seedr001')
  const sale5 = byShort('seeds005')
  const unit7 = byShort('seeds007')
  const city = { state: 'CA', city: markets[0].city, slug: markets[0].city_slug }
  const cityLabel = `${city.city}, ${city.state}`
  const cityBase = `/${city.state.toLowerCase()}/${city.slug}`

  // The homes the city page lists: those from public records (not `user`, not `overture`).
  const homes = await ctx.db.from('properties').select('id', { count: 'exact', head: true }).eq('state', city.state).eq('city_slug', city.slug).not('source', 'in', '(user,overture)')
  if (homes.error) throw new Error(homes.error.message)
  const totalHomes = homes.count ?? 0
  // The city page is indexable only when the city has an indexable home (sample homes count only when sample indexing is on).
  const cityRow = PAGE_ERROR(await ctx.db.from('public_cities').select('*').eq('state', city.state).eq('city_slug', city.slug).single())
  const cityIndexable = cityRow.indexable_count + (ctx.indexSample ? cityRow.sample_indexable_count : 0) > 0
  const addressCount = addressStoreConfigured() ? ((await getCityInfo(city.state, city.slug).catch(() => null))?.addresses ?? null) : null

  // Sale rows of a home, for the table
  const salesOf = async (propertyId) =>
    PAGE_ERROR(await ctx.db.from('property_sales').select('sale_date,price_cents,doc_type').eq('property_id', propertyId).order('sale_date', { ascending: false }))
  const saleText = (sales) =>
    sales.flatMap((sale) => [formatDate(sale.sale_date), sale.price_cents === null ? 'Not disclosed' : formatMoney(sale.price_cents)])

  const homeFor = async (listing) =>
    PAGE_ERROR(await ctx.db.from('properties').select('*').eq('id', listing.property_id).single())

  const specs = []
  const base = (spec) => ({ status: 200, noindex: false, notContains: [], jsonld: {}, minJsonLd: PAGES_WITHOUT_JSON_LD.includes(spec.path) ? 0 : 1, ...spec })

  // Home
  const sampleCards = [...cardText(rent1), ...cardText(sale5)]
  specs.push(
    base({
      id: 'home',
      path: '/',
      h1: 'Find your next home',
      canonical: origin,
      contains: ['Newest rentals', 'Newest homes for sale', 'Browse by city', cityLabel, 'List your home free', 'Are you the owner?', ...sampleCards],
      jsonld: { requireTypes: ['Organization', 'WebSite'], forbidTypes: ['RealEstateListing', 'Offer'] },
    }),
  )

  // City, page 1 and page 2
  const pageCount = Math.max(1, Math.ceil(totalHomes / PAGE_SIZE))
  specs.push(
    base({
      id: 'city',
      path: cityBase,
      h1: `Homes in ${cityLabel}`,
      canonical: origin + cityBase,
      noindex: !cityIndexable,
      contains: [
        'Homes on record',
        'From public records',
        String(totalHomes.toLocaleString('en-US')),
        ...(addressCount !== null ? ['Addresses', 'From open address data', addressCount.toLocaleString('en-US')] : []),
        'Newest rentals',
        'All homes',
        'Browse Citrus Heights listings',
        ...sampleCards.slice(0, 2),
      ],
      jsonld: { requireTypes: ['BreadcrumbList', 'ItemList'], forbidTypes: ['RealEstateListing', 'Offer'] },
    }),
  )
  if (pageCount >= 2) {
    specs.push(
      base({
        id: 'city-page-2',
        path: `${cityBase}?page=2`,
        h1: `Homes in ${cityLabel}`,
        canonical: `${origin}${cityBase}?page=2`,
        noindex: !cityIndexable,
        contains: [`Page 2 of ${pageCount}`],
        jsonld: { requireTypes: ['BreadcrumbList', 'ItemList'] },
      }),
    )
  } else {
    specs.push({ id: 'city-page-2', path: `${cityBase}?page=2`, status: 404, note: `${totalHomes} homes fit on one page of ${PAGE_SIZE}, so page 2 does not exist` })
  }

  // Landing pages
  const landing = async (id, kindSlug, kind, bedsSlug, maxPrice, headingText) => {
    const beds = BED_BUCKETS.find((bucket) => bucket.slug === bedsSlug) ?? null
    const matches = listings.filter((listing) => onLanding(listing, { kind, beds, maxPrice }))
    const segments = [kindSlug, ...(bedsSlug ? [bedsSlug] : []), ...(maxPrice !== null ? [`under-${maxPrice}`] : [])]
    const path = `${cityBase}/${segments.join('/')}`
    return base({
      id,
      path,
      h1: headingText,
      canonical: origin + path,
      noindex: matches.length === 0,
      // A page with nothing to show offers the newest six listings of that kind instead.
      cards: matches.length ? Math.min(matches.length, PAGE_SIZE) : Math.min(6, listings.filter((listing) => listing.kind === kind).length),
      contains: matches.length ? matches.slice(0, 8).flatMap(cardText) : [`No ${kind === 'rent' ? 'rentals' : 'homes for sale'} match right now`, 'Nearby pages'],
      jsonld: { requireTypes: ['BreadcrumbList', ...(matches.length ? ['ItemList'] : [])], forbidTypes: ['RealEstateListing', 'Offer'] },
      expectedMatches: matches.length,
    })
  }
  specs.push(await landing('landing-rentals', 'rentals', 'rent', null, null, `Rentals in ${cityLabel}`))
  specs.push(await landing('landing-rentals-band', 'rentals', 'rent', null, PRICE_BANDS.rent[1], `Rentals in ${cityLabel} under ${formatMoney(PRICE_BANDS.rent[1] * 100)}`))
  specs.push(await landing('landing-rentals-2bed-band', 'rentals', 'rent', '2-bedroom', PRICE_BANDS.rent[1], `2 bedroom rentals in ${cityLabel} under ${formatMoney(PRICE_BANDS.rent[1] * 100)}`))
  specs.push(await landing('landing-sale', 'homes-for-sale', 'sale', null, null, `Homes for sale in ${cityLabel}`))
  const zero = await landing('landing-zero', 'rentals', 'rent', 'studio', PRICE_BANDS.rent[0], `Studio rentals in ${cityLabel} under ${formatMoney(PRICE_BANDS.rent[0] * 100)}`)
  specs.push(zero)

  // Property pages
  const property = async (id, listing, home, extra = {}) => {
    const sales = await salesOf(home.id)
    const own = listings.filter((item) => item.property_id === home.id)
    const street = formatStreet(home)
    const sample = home.is_sample && !ctx.indexSample
    return base({
      id,
      path: paths(home),
      h1: street,
      canonical: origin + paths(home),
      noindex: sample || (home.source === 'user' && own.length === 0),
      sales: sales.length,
      residence: residenceType(home.property_type),
      contains: [
        'Home facts',
        'Property type',
        'Sale history',
        'Recorded sales of this home, newest first',
        'More about this home',
        'Planned',
        'Are you the owner?',
        ...(home.is_sample ? ['Sample data'] : []),
        ...saleText(sales),
        ...own.flatMap((item) => [item.title, formatPrice(item.price_cents, item.kind), item.kind === 'rent' ? 'For rent' : 'For sale']),
      ],
      jsonld: own.length
        ? { requireTypes: [residenceType(home.property_type), 'RealEstateListing', 'Offer', 'PostalAddress', 'BreadcrumbList'] }
        : { requireTypes: [residenceType(home.property_type), 'PostalAddress', 'BreadcrumbList'], forbidTypes: ['RealEstateListing', 'Offer'] },
      ...extra,
    })
  }
  const rentHome = await homeFor(rent1)
  const saleHome = await homeFor(sale5)
  const unitHome = await homeFor(unit7)
  const free = await ctx.freeHomes()
  if (free.length === 0) throw new Error('no sample home without a listing or claim is left')
  const bareHome = await ctx.db.from('properties').select('*').eq('id', free[free.length - 1].id).single().then(PAGE_ERROR)
  specs.push(await property('property-rental', rent1, rentHome, { title: rent1.title }))
  specs.push(await property('property-sale', sale5, saleHome))
  specs.push(await property('property-unlisted', null, bareHome))
  specs.push(await property('property-unit', unit7, unitHome))

  // Share page
  const shareHome = rentHome
  specs.push(
    base({
      id: 'share',
      path: `/l/${rent1.short_id}`,
      h1: formatStreet(shareHome),
      canonical: origin + paths(shareHome),
      ogUrl: `${origin}/l/${rent1.short_id}`,
      noindex: true,
      contains: [rent1.title, formatPrice(rent1.price_cents, 'rent'), 'For rent', 'Sale history'],
      jsonld: { requireTypes: ['RealEstateListing', 'Offer', 'BreadcrumbList'] },
    }),
  )

  // Post, search
  specs.push(
    base({
      id: 'post',
      path: '/post',
      h1: 'List your home free',
      canonical: `${origin}/post`,
      contains: ['Start your listing'],
      jsonld: { requireTypes: ['BreadcrumbList'], forbidTypes: ['RealEstateListing', 'Offer'] },
    }),
  )
  specs.push(
    base({
      id: 'data-sources',
      path: '/data-sources',
      h1: 'Data sources',
      canonical: `${origin}/data-sources`,
      contains: ['Addresses', 'Neighborhood statistics', 'Flood zones', 'ZIP codes, cities and counties', 'Listings and owner details'],
      jsonld: { requireTypes: ['BreadcrumbList'], forbidTypes: ['RealEstateListing', 'Offer'] },
    }),
  )
  specs.push(base({ id: 'search', path: '/search?kind=rent', h1: 'Search', canonical: `${origin}/search`, noindex: true, contains: ['Search'] }))

  return specs
}

/** Pages that must answer 404, with a reason. Reads the hidden seed listings' short ids. */
export function notFoundPaths() {
  return [
    ['/l/seedp008', 'a paused listing has no share page'],
    ['/l/seedx009', 'an expired listing has no share page'],
    ['/l/zzzzzzzz', 'an unknown share id'],
    ['/ca/citrus-heights/0-nowhere-street', 'an unknown address'],
    ['/ca/nowhere-city/7421-quillfeather-way', 'an unknown city'],
    ['/CA/citrus-heights/7421-quillfeather-way', 'an upper-case state'],
    ['/ca/citrus-heights/rentals/9-bedroom', 'an unknown bedroom value'],
    ['/ca/citrus-heights/rentals/under-300000', 'a sale band under rentals'],
    ['/ca/citrus-heights/homes-for-sale/under-2000', 'a rental band under homes for sale'],
    ['/ca/citrus-heights/rentals/under-2000/2-bedroom', 'the band before the bedrooms'],
    ['/ca/citrus-heights/rentals/2-bedroom/under-2000/extra', 'an extra segment'],
    ['/ca/citrus-heights?page=abc', 'a page number that is not a number'],
  ]
}
