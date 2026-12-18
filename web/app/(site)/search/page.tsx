// Search: rentals and homes for sale by filter, plus the homes whose address matches, which is
// how an owner finds their home to claim it. Rendered per request; never indexed.
import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { PropertyCard } from '@/components/site/PropertyCard'
import { Empty, Header } from '@/components/ui/ui'
import { AddressResultCard } from '@/components/listings/browse/AddressResultCard'
import { FilterBar } from '@/components/listings/browse/FilterBar'
import { ListingGrid } from '@/components/listings/browse/ListingGrid'
import { pageMetadata } from '@/components/listings/browse/meta'
import { Pagination } from '@/components/listings/browse/Pagination'
import { parseSearch, type RawParams } from '@/components/listings/browse/search-params'
import { planSearch } from '@/components/listings/browse/search-plan'
import { PAGE_SIZE } from '@/lib/listings/config'
import { plural } from '@/lib/listings/format'
import { comboForSearch } from '@/lib/listings/landing'
import { searchListings } from '@/lib/listings/queries'
import { claimNewPath, landingPath, postPath, searchPath } from '@/lib/listings/urls'

type Props = { searchParams: Promise<RawParams> }

/** The query string of a request, so the plan can be cached per request by one string. */
function queryOf(raw: RawParams): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item)
  }
  return query.toString()
}

function rawOf(query: string): RawParams {
  const raw: Record<string, string | string[]> = {}
  for (const [key, value] of new URLSearchParams(query)) {
    const known = raw[key]
    raw[key] = known === undefined ? value : Array.isArray(known) ? [...known, value] : [known, value]
  }
  return raw
}

/** One plan per request: the page and its metadata both need it. */
const planFor = cache(async (query: string) => {
  const parsed = parseSearch(rawOf(query))
  return { parsed, plan: await planSearch(parsed) }
})

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { parsed, plan } = await planFor(queryOf(await searchParams))
  let path = '/search'
  // A search that is exactly a landing page names that page as its canonical (a city, not a ZIP).
  if (parsed.explicitKind && plan.place?.citySlug && !plan.place.zip && !plan.address && !plan.unknownPlace && parsed.page === 1) {
    const combo = comboForSearch({
      kind: parsed.explicitKind,
      beds: parsed.beds !== undefined && parsed.beds < 4 ? parsed.beds : undefined,
      minBeds: parsed.beds === 4 ? 4 : undefined,
      min: parsed.min,
      max: parsed.max,
      baths: parsed.baths,
      q: parsed.q,
    })
    if (combo) path = landingPath({ state: plan.place.state, city_slug: plan.place.citySlug }, combo)
  }
  return pageMetadata({
    title: 'Search rentals and homes for sale',
    description: 'Search rentals and homes for sale by owner, or find a home by its address.',
    path,
    noindex: true,
  })
}

/** The place a lone place typed into the address box named, as the city field shows it. */
function placeText(plan: { place: { state: string; city?: string; zip?: string } | null; address: string }): string {
  if (!plan.place || plan.address !== '') return ''
  if (plan.place.zip) return plan.place.zip
  return plan.place.city ? `${plan.place.city}, ${plan.place.state}` : ''
}

const NOTES = {
  none: 'Check the spelling and the house number. Addresses come from open address data, and some areas are not covered yet.',
  'need-number': 'Start with the house number, for example 7501 Sunrise Blvd.',
  'need-place': 'Add a city and state or a ZIP code to find an address.',
  unavailable: 'Address search is not available right now. Try again in a moment.',
} as const

function nounFor(kind: 'rent' | 'sale', count: number): string {
  return kind === 'rent' ? plural(count, 'rental') : plural(count, 'home') + ' for sale'
}

export default async function SearchPage({ searchParams }: Props) {
  const raw = await searchParams
  const { parsed, plan } = await planFor(queryOf(raw))
  const results = plan.unknownPlace ? null : await searchListings(plan.filters, { page: parsed.page, pageSize: PAGE_SIZE })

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
          city: parsed.city || parsed.zipParam || placeText(plan),
          min: parsed.min === undefined ? '' : String(parsed.min),
          max: parsed.max === undefined ? '' : String(parsed.max),
          beds: parsed.beds === undefined ? '' : String(parsed.beds),
          baths: parsed.baths === undefined ? '' : String(parsed.baths),
          q: plan.address,
        }}
      />

      {plan.unknownPlace && (
        <p className="ls-note" role="status">
          We could not find that city or ZIP code. Enter a city with its state, for example San Diego, CA, or a 5-digit ZIP
          code.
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

      {plan.address && !plan.unknownPlace && (
        <section className="ls-section" aria-labelledby="ls-homes">
          <h2 id="ls-homes">Homes matching this address</h2>
          {plan.homes.length > 0 || plan.addresses.length > 0 ? (
            <>
              <div className="ls-cards">
                {plan.homes.map((home) => (
                  <PropertyCard key={home.id} property={home} />
                ))}
                {plan.addresses.map((address) => (
                  <AddressResultCard key={address.path} address={address} />
                ))}
              </div>
              {plan.homes.length > 0 && (
                <p className="ls-lede">Own one of these homes? Open its page to claim it and add your details.</p>
              )}
            </>
          ) : (
            <div className="card">
              <Empty title="No address matches" detail={NOTES[plan.addressNote]} />
            </div>
          )}
          <p className="ls-lede">
            Is your home not here?{' '}
            <Link href={claimNewPath({ zip: plan.place?.zip, address: plan.street })} prefetch={false}>
              Add its address and claim it
            </Link>
            .
          </p>
        </section>
      )}
    </div>
  )
}
