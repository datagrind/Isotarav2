// One of the poster's listings: what it is, its state, and the small POST forms that change it.
// Server component; the share control is the shared client component. The link to the public page
// is not prefetched: a prefetch would re-render that page at the very moment a button here changes
// it (see lib/listings/revalidate.ts).
import Link from 'next/link'
import { ExternalLink, Pencil } from 'lucide-react'
import { ShareButton } from '@/components/listings/property/ShareButton'
import { displayStatus, STATUS_LABEL, type DisplayStatus, type ListingWithHome } from '@/lib/listings/account/listings'
import { renewListing, setListingStatus } from '@/lib/listings/actions/listings'
import { formatBeds, formatBaths, formatDate, formatPrice, formatStreet, kindLabel } from '@/lib/listings/format'
import { absoluteUrl, accountListingsPath, editListingPath, propertyPath, sharePath } from '@/lib/listings/urls'

const TONE: Record<DisplayStatus, string> = { active: 'green', paused: 'amber', closed: '', expired: 'red' }

function StatusButton({ id, status, label, primary }: { id: string; status: 'active' | 'paused' | 'closed'; label: string; primary?: boolean }) {
  return (
    <form action={setListingStatus}>
      <input type="hidden" name="listing_id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="next" value={accountListingsPath} />
      <button className={primary ? 'btn primary' : 'btn'} type="submit">
        {label}
      </button>
    </form>
  )
}

export function ListingRow({ listing }: { listing: ListingWithHome }) {
  const status = displayStatus(listing)
  const street = formatStreet(listing.property)
  const facts = [formatBeds(listing.beds), formatBaths(listing.baths)].filter(Boolean).join(' · ')
  const headingId = `listing-${listing.id}`

  return (
    <li className="card ls-listing-row" aria-labelledby={headingId}>
      <div className="ls-listing-main">
        <div className="ls-listing-title">
          <h2 id={headingId}>{street}</h2>
          <p className="ls-badges">
            <span className={'pill ' + TONE[status]}>{STATUS_LABEL[status]}</span>
            <span className={listing.kind === 'sale' ? 'pill ls-sale' : 'pill green'}>{kindLabel(listing.kind)}</span>
            {listing.source === 'isotara' && <span className="pill">From Isotara</span>}
          </p>
        </div>
        <p className="ls-listing-price">{formatPrice(listing.price_cents, listing.kind)}</p>
        <p className="muted">
          {listing.title}
          {facts ? ` · ${facts}` : ''}
        </p>
        <p className="muted">
          {status === 'expired' ? 'Expired' : 'Expires'} {formatDate(listing.expires_at)}
        </p>
      </div>

      <div className="ls-listing-actions">
        <form action={renewListing}>
          <input type="hidden" name="listing_id" value={listing.id} />
          <input type="hidden" name="next" value={accountListingsPath} />
          <button className={status === 'expired' ? 'btn primary' : 'btn'} type="submit">
            Renew
          </button>
        </form>
        {status === 'active' && <StatusButton id={listing.id} status="paused" label="Pause" />}
        {(status === 'paused' || status === 'expired') && <StatusButton id={listing.id} status="active" label="Resume" />}
        {status === 'closed' && <StatusButton id={listing.id} status="active" label="Reopen" />}
        {status !== 'closed' && <StatusButton id={listing.id} status="closed" label="Close" />}
        <Link className="btn" href={editListingPath(listing.id)}>
          <Pencil aria-hidden="true" /> Edit
        </Link>
        <Link className="btn" href={propertyPath(listing.property)} prefetch={false}>
          View <ExternalLink aria-hidden="true" />
          <span className="ls-sr-only"> public page for {street}</span>
        </Link>
      </div>
      <ShareButton url={absoluteUrl(sharePath(listing.short_id))} title={listing.title} />
    </li>
  )
}
