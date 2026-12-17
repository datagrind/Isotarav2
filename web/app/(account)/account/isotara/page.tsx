// Publish rentals managed in Isotara with one action. The list comes from the managed-rentals
// contract table (decision D3); row-level security shows a user only their own rentals.
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Notice } from '@/components/listings/post/Notice'
import { PublishRow } from '@/components/listings/post/PublishRow'
import { Empty, Header } from '@/components/ui/ui'
import { displayStatus, listOwnListings } from '@/lib/listings/account/listings'
import { plural } from '@/lib/listings/format'
import { createSupabaseManagedRentalSource } from '@/lib/listings/sources/managed-rentals'
import { accountListingsPath, accountPath, isotaraPublishPath, newListingPath, propertyPath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Publish from Isotara',
  robots: { index: false, follow: false },
}

type Props = { searchParams: Promise<{ notice?: string; error?: string }> }

export default async function IsotaraPublishPage({ searchParams }: Props) {
  const user = await requireUser(isotaraPublishPath)
  const { notice, error } = await searchParams
  const supabase = await createServerSupabase()
  const [rentals, listings] = await Promise.all([
    createSupabaseManagedRentalSource(supabase).listForOwner(user.id),
    listOwnListings(supabase, user.id),
  ])
  const byRef = new Map(listings.filter((row) => row.source === 'isotara' && row.source_ref).map((row) => [row.source_ref as string, row]))

  return (
    <div className="ls-container narrow ls-page">
      <Header title="Publish from Isotara" subtitle={plural(rentals.length, 'managed rental')}>
        <Link className="btn" href={accountPath}>
          <ArrowLeft aria-hidden="true" /> Your account
        </Link>
        <Link className="btn" href={accountListingsPath}>
          Your listings
        </Link>
      </Header>

      <Notice notice={notice} error={error} />

      {rentals.length === 0 ? (
        <div className="card">
          <Empty
            title="No managed rentals yet"
            detail="Rentals you manage in the Isotara workspace appear here, and you can publish each one with a single button. You can also post a listing by hand."
          />
          <div className="actions ls-center-actions">
            <Link className="btn primary" href={newListingPath}>
              Post a listing
            </Link>
          </div>
        </div>
      ) : (
        <ul className="ls-listing-list">
          {rentals.map((rental) => {
            const listing = byRef.get(rental.source_ref)
            const published = Boolean(listing && displayStatus(listing) === 'active')
            return (
              <PublishRow
                key={rental.source_ref}
                rental={rental}
                published={published}
                publicPath={listing ? propertyPath(listing.property) : null}
              />
            )
          })}
        </ul>
      )}
    </div>
  )
}
