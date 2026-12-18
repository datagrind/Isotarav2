// The city page: counts, newest listings, the landing-page ladder, and every home in the city,
// paginated with ?page=N. Rendered per request because of the page parameter.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { House, KeyRound, MapPin, Tag } from 'lucide-react'
import { cityCounts, combosWithListings } from '@/components/listings/browse/data'
import { LandingLinks } from '@/components/listings/browse/LandingLinks'
import { ListingGrid } from '@/components/listings/browse/ListingGrid'
import { pageMetadata } from '@/components/listings/browse/meta'
import { Pagination } from '@/components/listings/browse/Pagination'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import { PropertyCard } from '@/components/site/PropertyCard'
import { Empty, Header } from '@/components/ui/ui'
import { PAGE_SIZE } from '@/lib/listings/config'
import { formatStreet, plural } from '@/lib/listings/format'
import { breadcrumbJsonLd, itemListJsonLd } from '@/lib/listings/jsonld'
import { getCity } from '@/lib/listings/cities'
import { listProperties, searchListings } from '@/lib/listings/queries'
import type { LandingCombo } from '@/lib/listings/types'
import { cityPath, dataSourcesPath, landingPath, postPath, propertyPath } from '@/lib/listings/urls'

type Props = {
  params: Promise<{ state: string; city: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** `undefined` for no parameter, 0 for one that is not a page number (a 404). */
function pageParam(raw: string | string[] | undefined): number {
  if (raw === undefined) return 1
  const text = Array.isArray(raw) ? raw[0] : raw
  return /^[1-9][0-9]{0,5}$/.test(text) ? Number(text) : 0
}

function pageHref(base: string, page: number): string {
  return page <= 1 ? base : `${base}?page=${page}`
}

async function loadCity(state: string, city: string) {
  if (state !== state.toLowerCase() || city !== city.toLowerCase()) return null
  return getCity(state, city)
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { state, city } = await params
  const found = await loadCity(state, city)
  if (!found) return { robots: { index: false, follow: false } }
  const page = pageParam((await searchParams).page)
  const label = `${found.city}, ${found.state}`
  return pageMetadata({
    title: `Homes in ${label}: rentals, homes for sale and home facts`,
    description: `Rentals and homes for sale by owner in ${label}, and a public page for every home with the facts on record.`,
    path: pageHref(cityPath(found), Math.max(page, 1)),
    noindex: found.indexableCount === 0,
  })
}

export default async function CityPage({ params, searchParams }: Props) {
  const { state, city } = await params
  const found = await loadCity(state, city)
  if (!found) notFound()
  const page = pageParam((await searchParams).page)
  if (page === 0) notFound()

  const ref = { state: found.state, citySlug: found.city_slug }
  const [counts, homes, newestRent, newestSale] = await Promise.all([
    cityCounts(found.state, found.city_slug),
    listProperties(ref, { page, pageSize: PAGE_SIZE }),
    page === 1 ? searchListings({ kind: 'rent', ...ref }, { pageSize: 6 }) : null,
    page === 1 ? searchListings({ kind: 'sale', ...ref }, { pageSize: 6 }) : null,
  ])
  const pageCount = Math.max(1, Math.ceil(homes.total / PAGE_SIZE))
  if (page > pageCount) notFound()

  const label = `${found.city}, ${found.state}`
  const base = cityPath(found)
  const rentRoot: LandingCombo = { kind: 'rent', beds: null, maxPrice: null }
  const saleRoot: LandingCombo = { kind: 'sale', beds: null, maxPrice: null }
  const ladder = (kind: 'rent' | 'sale') => {
    const root = kind === 'rent' ? rentRoot : saleRoot
    const rest = combosWithListings(kind, counts).filter(
      (item) => item.combo.beds !== null || item.combo.maxPrice !== null,
    )
    return [{ combo: root, count: counts.get(`${kind}|any|any`) ?? 0 }, ...rest]
  }
  const rentals = counts.get('rent|any|any') ?? 0
  const forSale = counts.get('sale|any|any') ?? 0

  const jsonLd = [
    breadcrumbJsonLd([
      { name: 'Home', path: '/' },
      { name: label, path: base },
    ]),
    ...(homes.rows.length > 0
      ? [
          itemListJsonLd({
            name: `Homes in ${label}`,
            path: pageHref(base, page),
            items: homes.rows.map((home) => ({ name: formatStreet(home), path: propertyPath(home) })),
          }),
        ]
      : []),
  ]

  return (
    <div className="ls-container ls-page">
      <JsonLd data={jsonLd} />
      <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label }]} />
      <Header title={`Homes in ${label}`} subtitle="Rentals, homes for sale by owner, and a public page for every address.">
        <Link className="btn primary" href={postPath}>
          List your home free
        </Link>
      </Header>

      <section className="ls-section" aria-label="Counts">
        <div className="stat-grid">
          {homes.total > 0 && (
            <div className="card stat">
              <span className="stat-label">
                <span className="tile-icon mint">
                  <House size={19} aria-hidden="true" />
                </span>
                Homes on record
              </span>
              <span className="stat-value">{homes.total.toLocaleString('en-US')}</span>
              <span className="stat-foot">From public records</span>
            </div>
          )}
          {found.addressCount !== null && (
            <div className="card stat">
              <span className="stat-label">
                <span className="tile-icon violet">
                  <MapPin size={19} aria-hidden="true" />
                </span>
                Addresses
              </span>
              <span className="stat-value">{found.addressCount.toLocaleString('en-US')}</span>
              <span className="stat-foot">
                <Link href={dataSourcesPath}>From open address data</Link>
              </span>
            </div>
          )}
          <div className="card stat">
            <span className="stat-label">
              <span className="tile-icon sky">
                <KeyRound size={19} aria-hidden="true" />
              </span>
              Rentals
            </span>
            <span className="stat-value">{rentals.toLocaleString('en-US')}</span>
            <span className="stat-foot">
              <Link href={landingPath(found, rentRoot)} prefetch={false}>
                Browse rentals
              </Link>
            </span>
          </div>
          <div className="card stat">
            <span className="stat-label">
              <span className="tile-icon gold">
                <Tag size={19} aria-hidden="true" />
              </span>
              Homes for sale
            </span>
            <span className="stat-value">{forSale.toLocaleString('en-US')}</span>
            <span className="stat-foot">
              <Link href={landingPath(found, saleRoot)} prefetch={false}>
                Browse homes for sale
              </Link>
            </span>
          </div>
        </div>
      </section>

      {newestRent && newestSale && (
        <>
          <section className="ls-section" aria-labelledby="ls-newest-rent">
            <h2 id="ls-newest-rent">Newest rentals</h2>
            {newestRent.rows.length > 0 ? (
              <ListingGrid listings={newestRent.rows} priorityCount={3} />
            ) : (
              <div className="card">
                <Empty title="No rentals listed yet" detail="Owners can list a rental free." />
              </div>
            )}
          </section>
          <section className="ls-section" aria-labelledby="ls-newest-sale">
            <h2 id="ls-newest-sale">Newest homes for sale</h2>
            {newestSale.rows.length > 0 ? (
              <ListingGrid listings={newestSale.rows} />
            ) : (
              <div className="card">
                <Empty title="No homes for sale listed yet" detail="Owners can list a home for sale free." />
              </div>
            )}
          </section>
        </>
      )}

      <section className="ls-section" aria-labelledby="ls-ladder">
        <h2 id="ls-ladder">Browse {found.city} listings</h2>
        <h3>Rentals</h3>
        <LandingLinks market={found} label={`Rentals in ${label}`} items={ladder('rent')} />
        <h3>Homes for sale</h3>
        <LandingLinks market={found} label={`Homes for sale in ${label}`} items={ladder('sale')} />
      </section>

      {homes.total > 0 ? (
        <section className="ls-section ls-deferred" aria-labelledby="ls-all">
          <h2 id="ls-all">All homes</h2>
          <p className="ls-lede">
            {plural(homes.total, 'home')} on record in {found.city}
            {pageCount > 1 ? `. Page ${page} of ${pageCount}.` : '.'}
          </p>
          <div className="ls-cards">
            {homes.rows.map((home) => (
              <PropertyCard key={home.id} property={home} />
            ))}
          </div>
          <Pagination page={page} pageCount={pageCount} hrefFor={(n) => pageHref(base, n)} />
        </section>
      ) : (
        <section className="ls-section" aria-labelledby="ls-find">
          <h2 id="ls-find">Find a home by its address</h2>
          <p className="ls-lede">
            {found.addressCount !== null
              ? `Every address in ${found.city} has a page. Enter a street address to open it.`
              : `Enter a street address in ${found.city} to find its page.`}
          </p>
          <search>
            <form className="card ls-find-address" action="/search" method="get" aria-labelledby="ls-find">
              <input type="hidden" name="city" value={label} />
              <div className="field">
                <label htmlFor="ls-find-q">Street address</label>
                <input id="ls-find-q" type="text" name="q" autoComplete="off" maxLength={100} required />
              </div>
              <div className="actions">
                <button type="submit" className="btn primary">
                  Search
                </button>
              </div>
            </form>
          </search>
        </section>
      )}
    </div>
  )
}
