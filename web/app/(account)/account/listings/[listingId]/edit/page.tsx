// Edit one of your own listings, and add its photos. A listing that is not yours, or does not
// exist, is a 404: row-level security returns nothing for somebody else's listing.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, CircleCheck, ExternalLink } from 'lucide-react'
import { ListingForm } from '@/components/listings/post/ListingForm'
import { PhotoUploader } from '@/components/listings/shared/PhotoUploader'
import { ShareButton } from '@/components/listings/property/ShareButton'
import { Header } from '@/components/ui/ui'
import { getListingContact, getOwnListing } from '@/lib/listings/account/listings'
import { listPhotos } from '@/lib/listings/account/photos'
import { formatAddress } from '@/lib/listings/format'
import { isUuid } from '@/lib/listings/slug'
import { absoluteUrl, accountListingsPath, editListingPath, propertyPath, sharePath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

type Props = {
  params: Promise<{ listingId: string }>
  searchParams: Promise<{ created?: string }>
}

export const metadata: Metadata = {
  title: 'Edit your listing',
  robots: { index: false, follow: false },
}

export default async function EditListingPage({ params, searchParams }: Props) {
  const { listingId } = await params
  if (!isUuid(listingId)) notFound()
  const user = await requireUser(editListingPath(listingId))
  const { created } = await searchParams

  const supabase = await createServerSupabase()
  const listing = await getOwnListing(supabase, user.id, listingId)
  if (!listing) notFound()
  const [contact, photos] = await Promise.all([
    getListingContact(supabase, listing.id),
    listPhotos(supabase, { type: 'listing', id: listing.id }),
  ])
  const shareUrl = absoluteUrl(sharePath(listing.short_id))

  return (
    <div className="ls-container narrow ls-page">
      <Header title="Edit your listing" subtitle={formatAddress(listing.property)}>
        <Link className="btn" href={accountListingsPath}>
          <ArrowLeft aria-hidden="true" /> Your listings
        </Link>
        <Link className="btn" href={propertyPath(listing.property)} prefetch={false}>
          View public page <ExternalLink aria-hidden="true" />
        </Link>
      </Header>

      {created === '1' && (
        <div className="ls-status" role="status">
          <CircleCheck size={20} aria-hidden="true" />
          <div className="ls-status-body">
            <p>
              <strong>Your listing is live.</strong> Add photos below to help it stand out.
            </p>
            <p>
              <Link href={propertyPath(listing.property)} prefetch={false}>
                See it on its public page
              </Link>
            </p>
            <ShareButton url={shareUrl} title={listing.title} />
          </div>
        </div>
      )}

      <div className="card ls-panel">
        <PhotoUploader parent={{ type: 'listing', id: listing.id }} userId={user.id} initial={photos} />
      </div>

      <div className="card ls-panel">
        <ListingForm
          mode="edit"
          listingId={listing.id}
          addressText={formatAddress(listing.property)}
          rentOnly={listing.source === 'isotara'}
          initial={{
            address_line: listing.property.address_line,
            unit: listing.property.unit ?? '',
            zip: listing.property.zip,
            kind: listing.kind,
            price: String(listing.price_cents / 100),
            beds: listing.beds === null ? '' : String(listing.beds),
            baths: listing.baths === null ? '' : String(listing.baths),
            sqft: listing.sqft === null ? '' : String(listing.sqft),
            unit_label: listing.unit_label ?? '',
            title: listing.title,
            description: listing.description,
            available_on: listing.available_on ?? '',
            contact_name: contact?.name ?? '',
            contact_email: contact?.email ?? '',
            contact_phone: contact?.phone ?? '',
          }}
        />
      </div>
    </div>
  )
}
