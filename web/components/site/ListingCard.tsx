// A listing card: the legacy .card.pr-tile markup with the kind, price and photo of a rental or
// a home for sale. A link to the home's page. Server component.
import Image from 'next/image'
import Link from 'next/link'
import { ArrowUpRight, MapPin } from 'lucide-react'
import { formatCityLine, formatHomeSummary, formatPrice, formatStreet, kindLabel } from '@/lib/listings/format'
import type { PublicListing } from '@/lib/listings/types'
import { coverPath, photoUrl, propertyPath } from '@/lib/listings/urls'
import { CARD_IMAGE_SIZES } from './PropertyCard'

export function ListingCard({ listing, priority = false }: { listing: PublicListing; priority?: boolean }) {
  const summary = formatHomeSummary(listing)
  const street = formatStreet(listing)
  const photo = listing.cover_path !== null
  // `priority` is for the first row of a page. Next.js 16 spells it preload + fetchPriority.
  const loading = priority ? { preload: true, loading: 'eager' as const, fetchPriority: 'high' as const } : {}
  return (
    <Link className="card pr-tile" href={propertyPath(listing)}>
      <Image
        src={photo ? photoUrl(listing.cover_path!) : coverPath(listing.property_id)}
        alt={photo ? `Photo of ${street}` : 'Illustration, not a photo of this home'}
        width={762}
        height={328}
        sizes={CARD_IMAGE_SIZES}
        {...loading}
      />
      {!photo && <span className="ls-cover-label">Illustration</span>}
      <div className="pr-info">
        <div className="ls-badges">
          <span className={'pill ' + (listing.kind === 'rent' ? 'green' : 'ls-sale')}>{kindLabel(listing.kind)}</span>
          {listing.is_sample && <span className="pill">Sample data</span>}
        </div>
        <div className="ls-price">{formatPrice(listing.price_cents, listing.kind)}</div>
        <div className="pr-split">
          <h3>{street}</h3>
          <ArrowUpRight size={19} aria-hidden="true" />
        </div>
        <div className="pr-address">
          <MapPin size={15} aria-hidden="true" />
          {formatCityLine(listing)}
        </div>
        {summary && <p className="ls-summary">{summary}</p>}
      </div>
    </Link>
  )
}
