// A long-tail landing page: city × rent or buy × bedrooms × price band. Shared by the
// /rentals and /homes-for-sale routes. Server component; the route files are static.
import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import { Empty, Header } from '@/components/ui/ui'
import { PAGE_SIZE } from '@/lib/listings/config'
import { formatStreet, plural } from '@/lib/listings/format'
import { breadcrumbJsonLd, itemListJsonLd } from '@/lib/listings/jsonld'
import {
  broaderCombos,
  comboFilters,
  comboKey,
  combosForKind,
  landingDescription,
  landingHeading,
  landingTitle,
  parseLandingSegments,
  relatedCombos,
} from '@/lib/listings/landing'
import { getCity } from '@/lib/listings/cities'
import { searchListings } from '@/lib/listings/queries'
import type { LandingCombo, ListingKind, PublicListing } from '@/lib/listings/types'
import { bandSlug, cityPath, landingPath, postPath, propertyPath, searchPath } from '@/lib/listings/urls'
import { activeCities, cityCounts, settle } from './data'
import { LandingLinks } from './LandingLinks'
import { ListingGrid } from './ListingGrid'
import { pageMetadata } from './meta'

/** Any object with a city's name, state and slug. */
type CityRef = { city: string; state: string; city_slug: string }

type Loaded = {
  market: CityRef
  combo: LandingCombo
  count: number
  counts: Map<string, number>
  listings: PublicListing[]
  fallback: PublicListing[]
}

/** One load per request, shared by generateMetadata and the page. Null means 404. */
const load = cache(async (kind: ListingKind, state: string, city: string, filters: string): Promise<Loaded | null> => {
  if (state !== state.toLowerCase() || city !== city.toLowerCase()) return null
  const combo = parseLandingSegments(kind, filters ? filters.split('/') : [])
  if (!combo) return null
  const market = await getCity(state, city)
  if (!market) return null
  const counts = await cityCounts(market.state, market.city_slug)
  const count = counts.get(comboKey(combo)) ?? 0
  const page = await searchListings(comboFilters(combo, market), { pageSize: PAGE_SIZE })
  // A page with nothing to show offers the newest listings of that kind in the city instead.
  const fallback =
    page.rows.length === 0
      ? (await searchListings({ kind, state: market.state, citySlug: market.city_slug }, { pageSize: 6 })).rows
      : []
  return { market, combo, count: Math.max(count, page.total), counts, listings: page.rows, fallback }
})

function key(filters: string[] | undefined): string {
  return (filters ?? []).join('/')
}

type Props = { kind: ListingKind; params: Promise<{ state: string; city: string; filters?: string[] }> }

export async function landingMetadata({ kind, params }: Props): Promise<Metadata> {
  const { state, city, filters } = await params
  const data = await load(kind, state, city, key(filters))
  if (!data) return { robots: { index: false, follow: false } }
  const { market, combo, count } = data
  return pageMetadata({
    title: landingTitle(combo, market),
    description: landingDescription(combo, market, count),
    path: landingPath(market, combo),
    noindex: count === 0,
  })
}

/** Every combination for every active city, for generateStaticParams. Empty when the database is unreachable. */
export async function landingStaticParams(kind: ListingKind): Promise<{ state: string; city: string; filters: string[] }[]> {
  const cities = await settle(() => activeCities(), [])
  return cities.flatMap((market) =>
    combosForKind(kind).map((combo) => ({
      state: market.state.toLowerCase(),
      city: market.city_slug,
      filters: [...(combo.beds ? [combo.beds.slug] : []), ...(combo.maxPrice !== null ? [bandSlug(combo.maxPrice)] : [])],
    })),
  )
}

function crumbLabel(combo: LandingCombo): string {
  const parts: string[] = []
  if (combo.beds) parts.push(combo.beds.label)
  if (combo.maxPrice !== null) parts.push(`under $${combo.maxPrice.toLocaleString('en-US')}`)
  return parts.join(' ')
}

export async function LandingPage({ kind, params }: Props) {
  const { state, city, filters } = await params
  const data = await load(kind, state, city, key(filters))
  if (!data) notFound()
  const { market, combo, count, counts, listings, fallback } = data

  const noun = kind === 'rent' ? 'rentals' : 'homes for sale'
  const heading = landingHeading(combo, market)
  const rootCombo: LandingCombo = { kind, beds: null, maxPrice: null }
  const rootPath = landingPath(market, rootCombo)
  const isRoot = comboKey(combo) === comboKey(rootCombo)

  const crumbs: { label: string; href?: string }[] = [
    { label: 'Home', href: '/' },
    { label: `${market.city}, ${market.state}`, href: cityPath(market) },
    { label: kind === 'rent' ? 'Rentals' : 'Homes for sale', ...(isRoot ? {} : { href: rootPath }) },
  ]
  if (!isRoot) crumbs.push({ label: crumbLabel(combo) })

  const withCount = (list: LandingCombo[]) =>
    list.map((item) => ({ combo: item, count: counts.get(comboKey(item)) ?? 0 }))
  // Broader pages: those with a listing, plus the kind root and the city page, which always exist.
  const broader = withCount(broaderCombos(combo)).filter(
    (item) => item.count > 0 || comboKey(item.combo) === comboKey(rootCombo),
  )
  const related = withCount(relatedCombos(combo)).filter((item) => item.count > 0)

  const shown = count === 0 ? [] : listings
  const jsonLd = [
    breadcrumbJsonLd([
      { name: 'Home', path: '/' },
      { name: `${market.city}, ${market.state}`, path: cityPath(market) },
      { name: kind === 'rent' ? 'Rentals' : 'Homes for sale', path: rootPath },
      ...(isRoot ? [] : [{ name: heading, path: landingPath(market, combo) }]),
    ]),
    ...(shown.length > 0
      ? [
          itemListJsonLd({
            name: heading,
            path: landingPath(market, combo),
            items: shown.map((listing) => ({ name: formatStreet(listing), path: propertyPath(listing) })),
          }),
        ]
      : []),
  ]

  const intro =
    count === 0
      ? `There are no ${noun} matching this page right now.`
      : `${plural(count, 'listing')} ${count === 1 ? 'matches' : 'match'} this page, newest first. Every home has its own public page.`

  return (
    <div className="ls-container ls-page">
      <JsonLd data={jsonLd} />
      <Breadcrumbs items={crumbs} />
      <Header title={heading} subtitle={intro}>
        <Link className="btn primary" href={postPath}>
          List your home free
        </Link>
      </Header>

      {shown.length > 0 ? (
        <section className="ls-section" aria-labelledby="ls-results">
          <h2 className="ls-sr-only" id="ls-results">
            {plural(count, 'listing')}
          </h2>
          <ListingGrid listings={shown} priorityCount={3} />
          {count > shown.length && (
            <p>
              <Link className="btn" href={searchPath(searchParamsFor(combo, market))} prefetch={false}>
                See all {count} in search
              </Link>
            </p>
          )}
        </section>
      ) : (
        <section className="ls-section" aria-labelledby="ls-none">
          <div className="card">
            <Empty
              title={`No ${noun} match right now`}
              detail="Nothing is listed on this page at the moment. Try one of the broader pages below, or list your own home free."
            />
          </div>
          <h2 id="ls-none" className="ls-sr-only">
            Nothing listed
          </h2>
        </section>
      )}

      {(broader.length > 0 || related.length > 0 || count === 0) && (
        <section className="ls-section" aria-labelledby="ls-more">
          <h2 id="ls-more">{count === 0 ? 'Nearby pages' : 'More searches'}</h2>
          <LandingLinks
            market={market}
            label="Broader pages"
            items={broader}
          />
          <p className="ls-all-homes">
            <Link href={cityPath(market)}>All homes in {market.city}, {market.state}</Link>
          </p>
          {related.length > 0 && (
            <>
              <h3>Related pages</h3>
              <LandingLinks market={market} label="Related pages" items={related} />
            </>
          )}
        </section>
      )}

      {count === 0 && fallback.length > 0 && (
        <section className="ls-section" aria-labelledby="ls-newest">
          <h2 id="ls-newest">
            Newest {noun} in {market.city}
          </h2>
          <ListingGrid listings={fallback} />
        </section>
      )}
    </div>
  )
}

/** The /search filters equal to a landing page (`beds=4` means 4 or more). */
function searchParamsFor(combo: LandingCombo, market: CityRef) {
  return {
    kind: combo.kind,
    city: market.city_slug,
    ...(combo.beds ? { beds: combo.beds.beds } : {}),
    ...(combo.maxPrice !== null ? { max: combo.maxPrice } : {}),
  }
}
