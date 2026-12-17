// Search: rentals and homes for sale by filter, plus the homes whose address matches, which is
// how an owner finds their home to claim it. Rendered per request; never indexed.
import type { Metadata } from 'next'
import Link from 'next/link'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { PropertyCard } from '@/components/site/PropertyCard'
import { Empty, Header } from '@/components/ui/ui'
import { allMarkets, findHomes } from '@/components/listings/browse/data'
import { FilterBar } from '@/components/listings/browse/FilterBar'
import { ListingGrid } from '@/components/listings/browse/ListingGrid'
import { pageMetadata } from '@/components/listings/browse/meta'
import { Pagination } from '@/components/listings/browse/Pagination'
import { parseSearch, planSearch, type RawParams } from '@/components/listings/browse/search-params'
import { PAGE_SIZE } from '@/lib/listings/config'
import { plural } from '@/lib/listings/format'
import { comboForSearch } from '@/lib/listings/landing'
import { searchListings } from '@/lib/listings/queries'
import { landingPath, postPath, searchPath } from '@/lib/listings/urls'

type Props = { searchParams: Promise<RawParams> }

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const raw = await searchParams
  const parsed = parseSearch(raw)
  const plan = planSearch(parsed, await allMarkets())
  let path = '/search'
  // A search that is exactly a landing page names that page as its canonical.
  if (parsed.explicitKind && plan.market && !plan.filters.zip && !plan.address && !plan.unknownCity && parsed.page === 1) {
    const combo = comboForSearch({
      kind: parsed.explicitKind,
      beds: parsed.beds !== undefined && parsed.beds < 4 ? parsed.beds : undefined,
      minBeds: parsed.beds === 4 ? 4 : undefined,
      min: parsed.min,
      max: parsed.max,
      baths: parsed.baths,
      q: parsed.q,
    })
    if (combo) path = landingPath(plan.market, combo)
  }
  return pageMetadata({
    title: 'Search rentals and homes for sale',
    description: 'Search rentals and homes for sale by owner, or find a home by its address.',
    path,
    noindex: true,
  })
}

function nounFor(kind: 'rent' | 'sale', count: number): string {
  return kind === 'rent' ? plural(count, 'rental') : plural(count, 'home') + ' for sale'
}

export default async function SearchPage({ searchParams }: Props) {
  const raw = await searchParams
  const parsed = parseSearch(raw)
  const markets = await allMarkets()
  const plan = planSearch(parsed, markets)
  const cityNames = [...new Set(markets.map((market) => `${market.city}, ${market.state}`))]

  const [results, homes] = plan.unknownCity
    ? [null, []]
    : await Promise.all([
        searchListings(plan.filters, { page: parsed.page, pageSize: PAGE_SIZE }),
        plan.address
          ? findHomes(plan.address, plan.market ? { state: plan.market.state, citySlug: plan.market.city_slug } : {})
          : Promise.resolve([]),
      ])

  const pageCount = results ? Math.max(1, Math.ceil(results.total / PAGE_SIZE)) : 1
  const hrefFor = (page: number) =>
    searchPath({
      kind: parsed.kind,
      city: parsed.city || undefined,
      zip: parsed.zipParam || undefined,
      min: parsed.min,
      max: parsed.max,
      beds: parsed.beds,
      baths: parsed.baths,
      q: parsed.q || undefined,
      page,
    })

  return (
    <div className="ls-container ls-page">
      <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Search' }]} />
      <Header title="Search" subtitle="Rentals and homes for sale by owner, or find a home by its address.">
        <Link className="btn primary" href={postPath}>
          List your home free
        </Link>
      </Header>

      <FilterBar
        focusAddress={raw.find === 'address'}
        values={{
          kind: parsed.kind,
          city: parsed.city || parsed.zipParam,
          min: parsed.min === undefined ? '' : String(parsed.min),
          max: parsed.max === undefined ? '' : String(parsed.max),
          beds: parsed.beds === undefined ? '' : String(parsed.beds),
          baths: parsed.baths === undefined ? '' : String(parsed.baths),
          q: plan.address,
        }}
      />

      {plan.unknownCity && (
        <p className="ls-note" role="status">
          Isotara Listings is live in {cityNames.length > 0 ? cityNames.join(', ') : 'no cities'} for now. No results for
          that city or ZIP.
        </p>
      )}

      {results && (
        <section className="ls-section" aria-labelledby="ls-results">
          <h2 id="ls-results">{nounFor(parsed.kind, results.total)}</h2>
          {results.rows.length > 0 ? (
            <ListingGrid listings={results.rows} priorityCount={3} />
          ) : (
            <div className="card">
              <Empty
                title={`No ${parsed.kind === 'rent' ? 'rentals' : 'homes for sale'} match these filters`}
                detail="Try a wider price range or fewer filters."
              />
            </div>
          )}
          <Pagination page={results.page} pageCount={pageCount} hrefFor={hrefFor} />
        </section>
      )}

      {plan.address && !plan.unknownCity && (
        <section className="ls-section" aria-labelledby="ls-homes">
          <h2 id="ls-homes">Homes matching this address</h2>
          {homes.length > 0 ? (
            <>
              <div className="ls-cards">
                {homes.map((home) => (
                  <PropertyCard key={home.id} property={home} />
                ))}
              </div>
              <p className="ls-lede">Own one of these homes? Open its page to claim it and add your details.</p>
            </>
          ) : (
            <div className="card">
              <Empty
                title="No homes match that address"
                detail="Check the spelling, or search with just the street name. Homes come from public parcel data."
              />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
