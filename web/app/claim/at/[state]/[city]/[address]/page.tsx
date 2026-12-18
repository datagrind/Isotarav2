// "Are you the owner?" for an address that has no home row yet (a bare page). Per request: it depends
// on who is signed in. Opening it never writes; the home is created when the form is submitted.
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { ClaimAtForm } from '@/components/listings/claim/ClaimAtForm'
import { Header } from '@/components/ui/ui'
import { addressKey, findAddress } from '@/lib/listings/addresses'
import { getPropertyByKey, getPropertyBySlug } from '@/lib/listings/queries'
import { claimAtPath, claimPath } from '@/lib/listings/urls'
import { requireUser } from '@/lib/supabase/session'

type Props = { params: Promise<{ state: string; city: string; address: string }> }

export const metadata: Metadata = {
  title: 'Are you the owner?',
  robots: { index: false, follow: false },
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

export default async function ClaimAtPage({ params }: Props) {
  const { state, city, address } = await params
  if (!/^[a-z]{2}$/.test(state) || !SLUG.test(city) || !SLUG.test(address)) notFound()

  await requireUser(claimAtPath({ state, city_slug: city, address_slug: address }))

  const row =
    (await getPropertyBySlug(state, city, address)) ?? (await getPropertyByKey(state, city, addressKey(address)))
  if (row) redirect(claimPath(row.id))

  const hit = await findAddress(state, city, address)
  if (!hit) notFound()

  const place = `${hit.city}, ${hit.state}${hit.zip ? ` ${hit.zip}` : ''}`
  return (
    <div className="ls-container narrow ls-page">
      <Header title={`Are you the owner of ${hit.addressLine}?`} subtitle={`${hit.addressLine}, ${place}`} />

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
        <h2 id="claim-act">Claim this home</h2>
        <ClaimAtForm state={hit.state.toLowerCase()} city={hit.citySlug} address={hit.addressSlug} needsZip={!hit.zip} />
      </section>
    </div>
  )
}
