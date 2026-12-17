// A home card: the legacy .card.pr-tile markup (src/Property.tsx) as a link to the home's page.
// Server component. Shows the illustrated cover, which is labelled as an illustration.
import Image from 'next/image'
import Link from 'next/link'
import { ArrowUpRight, MapPin } from 'lucide-react'
import { formatCityLine, formatHomeSummary, formatStreet } from '@/lib/listings/format'
import type { Property } from '@/lib/listings/types'
import { coverPath, propertyPath } from '@/lib/listings/urls'

export type PropertyCardData = Pick<
  Property,
  | 'id'
  | 'state'
  | 'city'
  | 'city_slug'
  | 'zip'
  | 'address_line'
  | 'unit'
  | 'address_slug'
  | 'beds'
  | 'baths'
  | 'sqft'
  | 'property_type'
  | 'is_sample'
>

/** Cards sit in the .pr-grid / .ls-cards columns: one, two, three across. */
export const CARD_IMAGE_SIZES = '(max-width: 639px) 100vw, (max-width: 959px) 50vw, (max-width: 1239px) 33vw, 360px'

export function PropertyCard({ property }: { property: PropertyCardData }) {
  const summary = formatHomeSummary(property)
  return (
    <Link className="card pr-tile" href={propertyPath(property)}>
      <Image
        src={coverPath(property.id)}
        alt="Illustration, not a photo of this home"
        width={762}
        height={328}
        sizes={CARD_IMAGE_SIZES}
      />
      <span className="ls-cover-label">Illustration</span>
      <div className="pr-info">
        {property.is_sample && (
          <div className="ls-badges">
            <span className="pill">Sample data</span>
          </div>
        )}
        <div className="pr-split">
          <h3>{formatStreet(property)}</h3>
          <ArrowUpRight size={19} aria-hidden="true" />
        </div>
        <div className="pr-address">
          <MapPin size={15} aria-hidden="true" />
          {formatCityLine(property)}
        </div>
        {summary && <p className="ls-summary">{summary}</p>}
      </div>
    </Link>
  )
}
