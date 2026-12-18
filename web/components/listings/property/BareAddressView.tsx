// The page of an address that has no home row: rendered on demand from the address file, never
// indexed, in no sitemap. It offers the two ways to bring a home to the site: claim it, or post a
// listing for it. Server component; opening it writes nothing.
import Link from 'next/link'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import { Header } from '@/components/ui/ui'
import type { AddressHit } from '@/lib/listings/addresses'
import { loadFactSlots } from '@/lib/listings/facts'
import { breadcrumbJsonLd } from '@/lib/listings/jsonld'
import { propertyFromHit } from '@/lib/listings/property-page'
import { claimAtPath, cityPath, dataSourcesPath, newListingAtPath, propertyPath } from '@/lib/listings/urls'
import { FactSlots } from './FactSlots'

export async function BareAddressView({ hit }: { hit: AddressHit }) {
  const ref = { state: hit.state, city_slug: hit.citySlug, address_slug: hit.addressSlug }
  const place = `${hit.city}, ${hit.state}`
  const slots = await loadFactSlots(propertyFromHit(hit))
  const facts: [string, string][] = [['City', hit.city], ['County', hit.county]]
  if (hit.zip) facts.push(['ZIP code', hit.zip])
  if (hit.units > 1) facts.push(['Homes at this address', `${hit.units.toLocaleString('en-US')} units`])
  return (
    <div className="ls-container ls-page">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: place, href: cityPath({ state: hit.state, city_slug: hit.citySlug }) },
          { label: hit.addressLine },
        ]}
      />
      <Header title={hit.addressLine} subtitle={hit.zip ? `${place} ${hit.zip}` : place} />
      <section className="ls-section" aria-labelledby="ls-address">
        <h2 id="ls-address">Address</h2>
        <div className="card ls-block">
          <dl className="ls-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="muted ls-source">Address from open address data: {hit.src}. <Link href={dataSourcesPath}>Data sources</Link></p>
        </div>
      </section>
      <FactSlots slots={slots} valuesOnly />
      <section className="card ls-block ls-claim" aria-labelledby="ls-claim">
        <div>
          <h2 id="ls-claim">Are you the owner?</h2>
          <p className="muted">
            Claim this home to add a description, correct its facts and add photos. Your details are shown once your
            claim is verified.
          </p>
        </div>
        <Link className="btn" href={claimAtPath(ref)}>
          Claim this home
        </Link>
      </section>
      <section className="card ls-block ls-claim" aria-labelledby="ls-list-home">
        <div>
          <h2 id="ls-list-home">Renting or selling this home?</h2>
          <p className="muted">Post a free listing for this address.</p>
        </div>
        <Link className="btn" href={newListingAtPath(ref)}>
          List this home
        </Link>
      </section>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: 'Home', path: '/' },
          { name: place, path: cityPath({ state: hit.state, city_slug: hit.citySlug }) },
          { name: hit.addressLine, path: propertyPath(ref) },
        ])}
      />
    </div>
  )
}
