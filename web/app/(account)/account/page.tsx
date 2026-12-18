// The account home: who you are, the homes you have claimed, and your listings.
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Search } from 'lucide-react'
import { StatusPill } from '@/components/listings/claim/VerificationStatus'
import { Avatar, Empty } from '@/components/ui/ui'
import { countOwnListings, listClaimsWithHomes } from '@/lib/listings/account/claims'
import { signOut } from '@/lib/listings/actions/auth'
import { formatCityLine, formatStreet, plural } from '@/lib/listings/format'
import {
  accountHomePath,
  accountListingsPath,
  accountPath,
  claimNewPath,
  isotaraPublishPath,
  newListingPath,
  propertyPath,
  searchPath,
} from '@/lib/listings/urls'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Your account',
  robots: { index: false, follow: false },
}

export default async function AccountPage() {
  const user = await requireUser(accountPath)
  const supabase = await createServerSupabase()
  const [claims, listingCount] = await Promise.all([
    listClaimsWithHomes(supabase, user.id),
    countOwnListings(supabase, user.id),
  ])
  const name = user.name ?? user.email ?? 'Your account'

  return (
    <div className="ls-container narrow ls-page">
      <div className="ls-greeting">
        <Avatar name={name} />
        <div>
          <h1>Hello, {name}</h1>
          {user.email && <p className="muted">{user.email}</p>}
        </div>
      </div>

      <section className="ls-section" aria-labelledby="homes-title">
        <h2 id="homes-title">Your homes</h2>
        {claims.length === 0 ? (
          <div className="card">
            <Empty title="No homes claimed yet" detail="Find your home and choose “Are you the owner?” to add details and photos." />
            <div className="actions ls-center-actions">
              <Link className="btn primary" href={searchPath()}>
                <Search aria-hidden="true" /> Find your home
              </Link>
              <Link className="btn" href={claimNewPath()}>
                Claim a home by its address
              </Link>
            </div>
          </div>
        ) : (
          <>
            <ul className="ls-claims">
              {claims.map((claim) => (
                <li className="card ls-claim" key={claim.id}>
                  <div>
                    <h3>{formatStreet(claim.property)}</h3>
                    <p className="muted">{formatCityLine(claim.property)}</p>
                  </div>
                  <StatusPill status={claim.status} />
                  <div className="actions">
                    <Link className="btn primary" href={accountHomePath(claim.property_id)}>
                      Edit details <ArrowRight aria-hidden="true" />
                    </Link>
                    <Link className="btn" href={propertyPath(claim.property)} prefetch={false}>
                      Public page
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            <div className="actions">
              <Link className="btn" href={claimNewPath()}>
                Claim a home by its address
              </Link>
            </div>
          </>
        )}
      </section>

      <section className="ls-section" aria-labelledby="listings-title">
        <h2 id="listings-title">Your listings</h2>
        <div className="card ls-panel">
          <p>You have {plural(listingCount, 'listing')}.</p>
          <div className="actions">
            <Link className="btn primary" href={newListingPath}>
              Post a listing
            </Link>
            <Link className="btn" href={accountListingsPath}>
              Manage listings
            </Link>
            <Link className="btn" href={isotaraPublishPath}>
              Publish from Isotara
            </Link>
          </div>
        </div>
      </section>

      <form action={signOut}>
        <button className="btn" type="submit">
          Sign out
        </button>
      </form>
    </div>
  )
}
