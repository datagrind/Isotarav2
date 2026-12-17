// Manage listings: every listing the signed-in user posted, with the actions that change it.
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, Plus } from 'lucide-react'
import { ListingRow } from '@/components/listings/post/ListingRow'
import { Notice } from '@/components/listings/post/Notice'
import { Empty, Header } from '@/components/ui/ui'
import { listOwnListings } from '@/lib/listings/account/listings'
import { plural } from '@/lib/listings/format'
import { accountListingsPath, accountPath, isotaraPublishPath, newListingPath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Your listings',
  robots: { index: false, follow: false },
}

type Props = { searchParams: Promise<{ notice?: string; error?: string }> }

export default async function ListingsPage({ searchParams }: Props) {
  const user = await requireUser(accountListingsPath)
  const { notice, error } = await searchParams
  const supabase = await createServerSupabase()
  const listings = await listOwnListings(supabase, user.id)

  return (
    <div className="ls-container narrow ls-page">
      <Header title="Your listings" subtitle={plural(listings.length, 'listing')}>
        <Link className="btn" href={accountPath}>
          <ArrowLeft aria-hidden="true" /> Your account
        </Link>
        <Link className="btn primary" href={newListingPath}>
          <Plus aria-hidden="true" /> Post a listing
        </Link>
      </Header>

      <Notice notice={notice} error={error} />

      {listings.length === 0 ? (
        <div className="card">
          <Empty title="No listings yet" detail="Post a rental or a home for sale by owner. It is free and takes a few minutes." />
          <div className="actions ls-center-actions">
            <Link className="btn primary" href={newListingPath}>
              Post a listing
            </Link>
            <Link className="btn" href={isotaraPublishPath}>
              Publish from Isotara
            </Link>
          </div>
        </div>
      ) : (
        <ul className="ls-listing-list">
          {listings.map((listing) => (
            <ListingRow key={listing.id} listing={listing} />
          ))}
        </ul>
      )}
    </div>
  )
}
