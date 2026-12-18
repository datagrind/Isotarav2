// Post a listing: the form. Signed-out visitors are sent through sign-in and come back here.
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ListingForm } from '@/components/listings/post/ListingForm'
import { Header } from '@/components/ui/ui'
import { findAddress } from '@/lib/listings/addresses'
import { accountListingsPath, newListingPath } from '@/lib/listings/urls'
import { requireUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Post a listing',
  robots: { index: false, follow: false },
}

const AT = /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/

export default async function NewListingPage({ searchParams }: { searchParams: Promise<{ at?: string | string[] }> }) {
  const { at } = await searchParams
  const match = typeof at === 'string' ? AT.exec(at) : null
  // `at` stays in the path given to requireUser so the chosen address survives sign-in.
  const user = await requireUser(match ? `${newListingPath}?at=${at}` : newListingPath)
  const hit = match ? await findAddress(match[1], match[2], match[3]).catch(() => null) : null

  return (
    <div className="ls-container narrow ls-page">
      <Header title="Post a listing" subtitle="Free for 60 days. Add photos on the next screen.">
        <Link className="btn" href={accountListingsPath}>
          <ArrowLeft aria-hidden="true" /> Your listings
        </Link>
      </Header>
      <div className="card ls-panel">
        <ListingForm
          mode="create"
          place={hit ? { state: hit.state, citySlug: hit.citySlug, city: hit.city } : undefined}
          initial={{
            address_line: hit?.addressLine ?? '',
            unit: '',
            zip: hit?.zip ?? '',
            kind: 'rent',
            price: '',
            beds: '',
            baths: '',
            sqft: '',
            unit_label: '',
            title: '',
            description: '',
            available_on: '',
            contact_name: user.name ?? '',
            contact_email: user.email ?? '',
            contact_phone: '',
          }}
        />
      </div>
    </div>
  )
}
