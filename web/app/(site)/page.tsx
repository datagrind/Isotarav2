// The home page: search, the newest listings, the live cities, popular searches and the two
// entry points (list a home, claim a home). Static, revalidated hourly.
import type { Metadata } from 'next'
import Link from 'next/link'
import { CalendarDays, House, Search, ShieldCheck } from 'lucide-react'
import { ListingGrid } from '@/components/listings/browse/ListingGrid'
import { activeCities, cityCounts, combosWithListings, settle } from '@/components/listings/browse/data'
import { pageMetadata } from '@/components/listings/browse/meta'
import { LandingLinks } from '@/components/listings/browse/LandingLinks'
import { JsonLd } from '@/components/site/JsonLd'
import Neighborhood from '@/components/site/Neighborhood'
import { Empty } from '@/components/ui/ui'
import { SITE_DESCRIPTION } from '@/lib/listings/config'
import { plural } from '@/lib/listings/format'
import { organizationJsonLd, websiteJsonLd } from '@/lib/listings/jsonld'
import { searchListings } from '@/lib/listings/queries'
import type { Market, PublicListing } from '@/lib/listings/types'
import { cityPath, postPath, searchPath } from '@/lib/listings/urls'

export const revalidate = 3600

export const metadata: Metadata = pageMetadata({
  title: 'Isotara: free rental and for-sale-by-owner listings',
  description: SITE_DESCRIPTION,
  path: '/',
})

/** "Citrus Heights", "A and B", "A, B and C"; null when there are too many to name. */
function cityPhrase(cities: Market[]): string | null {
  const names = cities.map((city) => city.city)
  if (names.length === 0 || names.length > 3) return null
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

type CityInfo = { market: Market; counts: Map<string, number> }

export default async function HomePage() {
  const cities = await settle(() => activeCities(), [] as Market[])
  const infos: CityInfo[] = await settle(
    async () => Promise.all(cities.map(async (market) => ({ market, counts: await cityCounts(market.state, market.city_slug) }))),
    [],
  )
  const empty: { rows: PublicListing[] } = { rows: [] }
  const [rentals, sales] = await Promise.all([
    settle(() => searchListings({ kind: 'rent' }, { pageSize: 6 }), { ...empty, total: 0, page: 1, pageSize: 6 }),
    settle(() => searchListings({ kind: 'sale' }, { pageSize: 6 }), { ...empty, total: 0, page: 1, pageSize: 6 }),
  ])

  const phrase = cityPhrase(cities)
  const title = phrase ? `Find a home in ${phrase}` : 'Find your next home'

  const popular = infos
    .flatMap(({ market, counts }) =>
      (['rent', 'sale'] as const).flatMap((kind) =>
        combosWithListings(kind, counts).map((item) => ({ market, ...item })),
      ),
    )
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)

  return (
    <div className="ls-container ls-page">
      <JsonLd data={[organizationJsonLd(), websiteJsonLd()]} />

      <section className="welcome ls-hero" aria-label="Search">
        <Neighborhood />
        <div>
          <div className="date">
            <CalendarDays size={15} aria-hidden="true" />
            Free for owners and renters
          </div>
          <h1>{title}</h1>
          <p>Rentals and homes for sale by owner, with a public page for every address.</p>
          <form className="ls-hero-search" action="/search" method="get" role="search" aria-label="Search homes">
            <div className="ls-switch" role="radiogroup" aria-label="Rent or buy">
              <label>
                <input type="radio" name="kind" value="rent" defaultChecked />
                Rent
              </label>
              <label>
                <input type="radio" name="kind" value="sale" />
                Buy
              </label>
            </div>
            <label className="pr-search">
              <span className="ls-sr-only">City, ZIP or address</span>
              <Search size={17} aria-hidden="true" />
              <input type="search" name="q" placeholder="City, ZIP or address" autoComplete="off" maxLength={100} />
            </label>
            <button type="submit" className="btn primary">
              Search
            </button>
          </form>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="ls-newest-rent">
        <h2 id="ls-newest-rent">Newest rentals</h2>
        {rentals.rows.length > 0 ? (
          <>
            <ListingGrid listings={rentals.rows} priorityCount={3} />
            <p>
              <Link className="btn" href={searchPath({ kind: 'rent' })} prefetch={false}>
                See all {plural(rentals.total, 'rental')}
              </Link>
            </p>
          </>
        ) : (
          <div className="card">
            <Empty title="No rentals listed yet" detail="Owners can list a rental free, and it shows up here." />
          </div>
        )}
      </section>

      <section className="ls-section" aria-labelledby="ls-newest-sale">
        <h2 id="ls-newest-sale">Newest homes for sale</h2>
        {sales.rows.length > 0 ? (
          <>
            <ListingGrid listings={sales.rows} priorityCount={rentals.rows.length > 0 ? 0 : 3} />
            <p>
              <Link className="btn" href={searchPath({ kind: 'sale' })} prefetch={false}>
                See all {plural(sales.total, 'home')} for sale
              </Link>
            </p>
          </>
        ) : (
          <div className="card">
            <Empty title="No homes for sale listed yet" detail="Owners can list a home for sale free, and it shows up here." />
          </div>
        )}
      </section>

      <section className="ls-section" aria-labelledby="ls-cities">
        <h2 id="ls-cities">Browse by city</h2>
        {infos.length > 0 ? (
          <ul className="ls-city-list">
            {infos.map(({ market, counts }) => (
              <li key={cityPath(market)}>
                <Link className="card ls-city" href={cityPath(market)} prefetch={false}>
                  <b>
                    {market.city}, {market.state}
                  </b>
                  <span className="muted">
                    {plural(counts.get('rent|any|any') ?? 0, 'rental')} · {counts.get('sale|any|any') ?? 0} for sale
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card">
            <Empty title="No cities are live yet" detail="Check back soon." />
          </div>
        )}
      </section>

      {popular.length > 0 && (
        <section className="ls-section" aria-labelledby="ls-popular">
          <h2 id="ls-popular">Popular searches</h2>
          <LandingLinks label="Popular searches" items={popular} />
        </section>
      )}

      <section className="ls-section" aria-labelledby="ls-entry">
        <h2 className="ls-sr-only" id="ls-entry">
          For owners
        </h2>
        <div className="ls-entry">
          <div className="card ls-entry-card">
            <House size={24} aria-hidden="true" />
            <h3>List your home free</h3>
            <p className="muted">
              Post a rental or a home for sale in a few minutes. No fees, and your listing gets its own public page.
            </p>
            <Link className="btn primary" href={postPath}>
              List your home free
            </Link>
          </div>
          <div className="card ls-entry-card">
            <ShieldCheck size={24} aria-hidden="true" />
            <h3>Are you the owner?</h3>
            <p className="muted">
              Every home already has a page built from public records. Find yours by its address to claim it and add
              your own details.
            </p>
            <Link className="btn" href={`${searchPath()}?find=address#address`} prefetch={false}>
              Find your home
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
