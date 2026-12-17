// The owner's editor for one claimed home. Everything here is private to the signed-in claimant
// until the claim is verified; the database enforces that, not this page.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { OwnerDetailsForm } from '@/components/listings/claim/OwnerDetailsForm'
import { VerificationStatus } from '@/components/listings/claim/VerificationStatus'
import { PhotoUploader } from '@/components/listings/shared/PhotoUploader'
import { Header } from '@/components/ui/ui'
import { getClaimForProperty, getOwnerDetails } from '@/lib/listings/account/claims'
import { listPhotos } from '@/lib/listings/account/photos'
import { formatAddress, formatStreet } from '@/lib/listings/format'
import { getPropertyById } from '@/lib/listings/queries'
import { accountHomePath, accountPath, claimPath, propertyPath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

type Props = { params: Promise<{ propertyId: string }> }

export const metadata: Metadata = {
  title: 'Your home',
  robots: { index: false, follow: false },
}

export default async function OwnerEditorPage({ params }: Props) {
  const { propertyId } = await params
  const user = await requireUser(accountHomePath(propertyId))
  const property = await getPropertyById(propertyId)
  if (!property) notFound()

  const supabase = await createServerSupabase()
  const claim = await getClaimForProperty(supabase, property.id, user.id)
  if (!claim) redirect(claimPath(property.id))

  const [details, photos] = await Promise.all([
    getOwnerDetails(supabase, claim.id),
    listPhotos(supabase, { type: 'claim', id: claim.id }),
  ])

  return (
    <div className="ls-container narrow ls-page">
      <Header title={formatStreet(property)} subtitle={formatAddress(property)}>
        <Link className="btn" href={accountPath}>
          <ArrowLeft aria-hidden="true" /> Your account
        </Link>
        <Link className="btn" href={propertyPath(property)} prefetch={false}>
          View public page <ExternalLink aria-hidden="true" />
        </Link>
      </Header>

      <VerificationStatus status={claim.status} />

      <div className="card ls-panel">
        <OwnerDetailsForm
          propertyId={property.id}
          saved={{
            description: details?.description ?? '',
            beds: details?.beds ?? null,
            baths: details?.baths ?? null,
            sqft: details?.sqft ?? null,
            features: details?.features ?? [],
          }}
        />
      </div>

      <div className="card ls-panel">
        <PhotoUploader parent={{ type: 'claim', id: claim.id }} userId={user.id} initial={photos} />
      </div>
    </div>
  )
}
