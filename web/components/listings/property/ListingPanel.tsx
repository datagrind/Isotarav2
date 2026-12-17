// One public listing: price, summary, text, trust badges, contact and share.
import { formatDate, formatHomeSummary, formatPrice, kindLabel } from '@/lib/listings/format'
import { getTrustProvider } from '@/lib/listings/verification/trust'
import type { Property, PublicListingDetail } from '@/lib/listings/types'
import { absoluteUrl, sharePath } from '@/lib/listings/urls'
import { ContactReveal } from './ContactReveal'
import { ShareButton } from './ShareButton'

export async function ListingPanel({
  listing,
  property,
}: {
  listing: PublicListingDetail
  property: Property
}) {
  const badges = await getTrustProvider().badges(listing, property)
  const summary = formatHomeSummary(listing)
  const id = `ls-listing-${listing.short_id}`
  return (
    <section className="card ls-block ls-listing" aria-labelledby={id}>
      <div className="ls-badges">
        <span className={'pill ' + (listing.kind === 'rent' ? 'green' : 'ls-sale')}>{kindLabel(listing.kind)}</span>
        {listing.unit_label && <span className="pill">{listing.unit_label}</span>}
      </div>
      <p className="ls-price ls-price-lg">{formatPrice(listing.price_cents, listing.kind)}</p>
      {summary && <p className="ls-listing-summary">{summary}</p>}
      {listing.available_on && <p className="muted">Available {formatDate(listing.available_on)}</p>}
      <h2 id={id} className="ls-listing-title">
        {listing.title}
      </h2>
      {listing.description && <p className="ls-prose">{listing.description}</p>}
      <p className="muted">Posted {formatDate(listing.published_at)}</p>
      {badges.length > 0 && (
        <ul className="ls-badges" aria-label="Verification">
          {badges.map((badge) => (
            <li key={badge.id} className="pill green" title={badge.description}>
              {badge.label}
            </li>
          ))}
        </ul>
      )}
      <div className="ls-actions">
        <ContactReveal shortId={listing.short_id} />
        <ShareButton url={absoluteUrl(sharePath(listing.short_id))} title={listing.title} />
      </div>
    </section>
  )
}
