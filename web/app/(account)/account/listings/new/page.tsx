// Post a listing: the form. Signed-out visitors are sent through sign-in and come back here.
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ListingForm } from '@/components/listings/post/ListingForm'
import { Header } from '@/components/ui/ui'
import { listActiveMarkets, marketsPhrase } from '@/lib/listings/account/listings'
import { accountListingsPath, newListingPath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Post a listing',
  robots: { index: false, follow: false },
}

export default async function NewListingPage() {
  const user = await requireUser(newListingPath)
  const supabase = await createServerSupabase()
  const markets = await listActiveMarkets(supabase)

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
          marketsPhrase={marketsPhrase(markets)}
          initial={{
            address_line: '',
            unit: '',
            zip: '',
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
