// "Are you the owner?" for one home. Per request: it depends on who is signed in.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ClaimForm } from '@/components/listings/claim/ClaimForm'
import { Header } from '@/components/ui/ui'
import { getClaimForProperty } from '@/lib/listings/account/claims'
import { formatAddress, formatStreet } from '@/lib/listings/format'
import { getPropertyById } from '@/lib/listings/queries'
import { accountHomePath, claimPath, signInPath, signUpPath } from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { getUser } from '@/lib/supabase/session'

type Props = { params: Promise<{ propertyId: string }> }

export const metadata: Metadata = {
  title: 'Are you the owner?',
  robots: { index: false, follow: false },
}

export default async function ClaimPage({ params }: Props) {
  const { propertyId } = await params
  const property = await getPropertyById(propertyId)
  if (!property) notFound()

  const user = await getUser()
  if (user) {
    const claim = await getClaimForProperty(await createServerSupabase(), property.id, user.id)
    if (claim) redirect(accountHomePath(property.id))
  }

  const street = formatStreet(property)
  const here = claimPath(property.id)
  return (
    <div className="ls-container narrow ls-page">
      <Header title={`Are you the owner of ${street}?`} subtitle={formatAddress(property)} />
      {property.is_sample && (
        <p>
          <span className="pill">Sample data</span>
        </p>
      )}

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

      <section className="card ls-panel" aria-labelledby="claim-act">
        <h2 id="claim-act">{user ? 'Claim this home' : 'Create an account to continue'}</h2>
        {user ? (
          <ClaimForm propertyId={property.id} />
        ) : (
          <div className="actions">
            <Link className="btn primary" href={signUpPath(here)}>
              Create an account
            </Link>
            <Link className="btn" href={signInPath(here)}>
              Sign in
            </Link>
          </div>
        )}
      </section>
    </div>
  )
}
