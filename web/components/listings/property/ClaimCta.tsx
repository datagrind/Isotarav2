import Link from 'next/link'
import { claimPath } from '@/lib/listings/urls'

export function ClaimCta({ propertyId }: { propertyId: string }) {
  return (
    <section className="card ls-block ls-claim" aria-labelledby="ls-claim">
      <div>
        <h2 id="ls-claim">Are you the owner?</h2>
        <p className="muted">
          Claim this home to add a description, correct its facts and add photos. Your details are shown once your
          claim is verified.
        </p>
      </div>
      <Link className="btn" href={claimPath(propertyId)}>
        Claim this home
      </Link>
    </section>
  )
}
