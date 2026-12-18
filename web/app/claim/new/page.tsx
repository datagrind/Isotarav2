// "Claim your home" for an address that has no page: the visitor types it. Per request: it depends on
// who is signed in. Opening it never writes; the home is created when the form is submitted.
import type { Metadata } from 'next'
import { ClaimNewForm } from '@/components/listings/claim/ClaimNewForm'
import { Header } from '@/components/ui/ui'
import { LIMITS } from '@/lib/listings/config'
import { claimNewPath } from '@/lib/listings/urls'
import { requireUser } from '@/lib/supabase/session'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export const metadata: Metadata = {
  title: 'Claim your home',
  robots: { index: false, follow: false },
}

export default async function ClaimNewPage({ searchParams }: Props) {
  const raw = await searchParams
  const zipValue = raw.zip
  const addressValue = raw.address
  const zip = typeof zipValue === 'string' && /^\d{5}$/.test(zipValue) ? zipValue : ''
  const address = typeof addressValue === 'string' && addressValue.length <= LIMITS.addressLine ? addressValue : ''

  await requireUser(claimNewPath({ zip, address }))

  return (
    <div className="ls-container narrow ls-page">
      <Header title="Claim your home" subtitle="Enter the address of your home. If it is not on Isotara yet, we add it." />

      <section className="card ls-panel" aria-labelledby="claim-act">
        <h2 id="claim-act">Your home&apos;s address</h2>
        <ClaimNewForm zip={zip} address={address} />
      </section>

      <section className="card ls-panel" aria-labelledby="claim-do">
        <h2 id="claim-do">What claiming lets you do</h2>
        <ul className="ls-list">
          <li>Add a description of the home</li>
          <li>Correct the bedrooms, bathrooms and living area</li>
          <li>List its features</li>
          <li>Add photos</li>
        </ul>
      </section>

      <section className="card ls-panel" aria-labelledby="claim-verify">
        <h2 id="claim-verify">How verification works</h2>
        <p>
          We plan to verify ownership by mailing a postcard with a code to this address. That is not available yet.
          Until your claim is verified, what you add stays private.
        </p>
      </section>
    </div>
  )
}
