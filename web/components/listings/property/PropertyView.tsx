// The whole public page of a home. One server component, used by the property page and the
// share page. With `focusShortId` that listing is shown first.
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import { Header } from '@/components/ui/ui'
import { loadFactSlots } from '@/lib/listings/facts'
import { formatCityLine, formatStreet, kindLabel } from '@/lib/listings/format'
import { propertyPageJsonLd } from '@/lib/listings/jsonld'
import type { PropertyPageData } from '@/lib/listings/types'
import { cityPath } from '@/lib/listings/urls'
import { ClaimCta } from './ClaimCta'
import { FactGrid } from './FactGrid'
import { FactSlots } from './FactSlots'
import { ListingPanel } from './ListingPanel'
import { OwnerDetails } from './OwnerDetails'
import { PhotoGallery } from './PhotoGallery'
import { SaleHistory } from './SaleHistory'

export async function PropertyView({ data, focusShortId }: { data: PropertyPageData; focusShortId?: string }) {
  const { property, market, sales, ownerDetails } = data
  const listings = [...data.listings].sort(
    (a, b) => Number(b.short_id === focusShortId) - Number(a.short_id === focusShortId),
  )
  const street = formatStreet(property)
  const slots = await loadFactSlots(property)
  const photos = listings.find((listing) => listing.photos.length > 0)?.photos ?? (listings.length === 0 ? ownerDetails?.photos : undefined) ?? []
  return (
    <div className="ls-container ls-page">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: `${market.city}, ${market.state}`, href: cityPath(market) },
          { label: street },
        ]}
      />
      <Header title={street} subtitle={formatCityLine(property)} />
      {(listings.length > 0 || property.is_sample) && (
        <div className="ls-badges">
          {listings.map((listing) => (
            <span key={listing.id} className={'pill ' + (listing.kind === 'rent' ? 'green' : 'ls-sale')}>
              {kindLabel(listing.kind)}
            </span>
          ))}
          {property.is_sample && <span className="pill">Sample data</span>}
        </div>
      )}
      <PhotoGallery photos={photos} propertyId={property.id} street={street} />
      {listings.map((listing) => (
        <ListingPanel key={listing.id} listing={listing} property={property} />
      ))}
      <FactGrid property={property} />
      <SaleHistory sales={sales} />
      {ownerDetails && <OwnerDetails details={ownerDetails} street={street} />}
      <FactSlots slots={slots} />
      <ClaimCta propertyId={property.id} />
      <JsonLd data={propertyPageJsonLd(data, focusShortId)} />
    </div>
  )
}
