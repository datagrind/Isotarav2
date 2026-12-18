// A search result for an address that has no home row yet: a link to its bare page, which offers
// to claim or list the home. Same card, title and line styles as PropertyCard. Server component.
import Link from 'next/link'
import { ArrowUpRight, MapPin } from 'lucide-react'
import type { AddressResult } from '@/components/listings/browse/search-plan'

export function AddressResultCard({ address }: { address: AddressResult }) {
  return (
    <Link className="card pr-tile" href={address.path}>
      <div className="pr-info">
        <div className="pr-split">
          <h3>{address.line}</h3>
          <ArrowUpRight size={19} aria-hidden="true" />
        </div>
        <div className="pr-address">
          <MapPin size={15} aria-hidden="true" />
          {address.cityLine}
        </div>
        <p className="muted">No listing yet. Open the page to claim or list this home.</p>
      </div>
    </Link>
  )
}
