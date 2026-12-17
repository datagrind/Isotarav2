// One rental managed in Isotara, with its single publishing control. Server component.
// The link to the public page is not prefetched: a prefetch would re-render that page at the very
// moment a button here changes it (see lib/listings/revalidate.ts).
import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { publishManagedRental, unpublishManagedRental } from '@/lib/listings/actions/publish'
import { formatBaths, formatBeds, formatCityLine, formatMoney, formatSqft, formatStreet } from '@/lib/listings/format'
import type { ManagedRental } from '@/lib/listings/types'

export function PublishRow({
  rental,
  published,
  publicPath,
}: {
  rental: ManagedRental
  /** True while a public listing exists for this rental. */
  published: boolean
  /** The public page of the rental's home, when it has a listing. */
  publicPath: string | null
}) {
  const street = formatStreet({ address_line: rental.address_line, unit: rental.unit_label })
  const facts = [formatBeds(rental.beds), formatBaths(rental.baths), formatSqft(rental.sqft)].filter(Boolean).join(' · ')
  // An id must not contain whitespace (aria-labelledby is a space-separated list).
  const headingId = `rental-${rental.source_ref.replace(/\s+/g, '-')}`

  return (
    <li className="card ls-listing-row" aria-labelledby={headingId}>
      <div className="ls-listing-main">
        <div className="ls-listing-title">
          <h2 id={headingId}>{street}</h2>
          {published && (
            <p className="ls-badges">
              <span className="pill green">Published</span>
            </p>
          )}
        </div>
        <p className="ls-listing-price">{formatMoney(rental.monthly_rent_cents)}/mo</p>
        <p className="muted">
          {formatCityLine(rental)}
          {facts ? ` · ${facts}` : ''}
        </p>
      </div>
      <div className="ls-listing-actions">
        {published ? (
          <>
            {publicPath && (
              <Link className="btn" href={publicPath} prefetch={false}>
                Published · View <ExternalLink aria-hidden="true" />
                <span className="ls-sr-only"> public page for {street}</span>
              </Link>
            )}
            <form action={unpublishManagedRental}>
              <input type="hidden" name="source_ref" value={rental.source_ref} />
              <button className="btn" type="submit">
                Unpublish
              </button>
            </form>
          </>
        ) : (
          <form action={publishManagedRental}>
            <input type="hidden" name="source_ref" value={rental.source_ref} />
            <button className="btn primary" type="submit">
              Publish<span className="ls-sr-only"> {street}</span>
            </button>
          </form>
        )}
      </div>
    </li>
  )
}
