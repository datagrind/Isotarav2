// "From the verified owner": what a verified claimant added. Only rendered when the query
// returned owner details, which it does only for a verified claim. Plain text throughout.
import Image from 'next/image'
import { formatHomeSummary } from '@/lib/listings/format'
import type { PropertyPageData } from '@/lib/listings/types'
import { photoUrl } from '@/lib/listings/urls'

export function OwnerDetails({ details, street }: { details: NonNullable<PropertyPageData['ownerDetails']>; street: string }) {
  const summary = formatHomeSummary(details)
  return (
    <section className="ls-section" aria-labelledby="ls-owner">
      <h2 id="ls-owner">From the verified owner</h2>
      <div className="card ls-block stack">
        {details.description && <p className="ls-prose">{details.description}</p>}
        {summary && (
          <p>
            <span className="muted">Owner&apos;s figures: </span>
            {summary}
          </p>
        )}
        {details.features.length > 0 && (
          <ul className="ls-features">
            {details.features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
        )}
        {details.photos.length > 0 && (
          <ul className="ls-strip" tabIndex={0} aria-label={`Owner photos of ${street}`}>
            {details.photos.map((photo, index) => (
              <li key={photo.id}>
                <Image
                  src={photoUrl(photo.storage_path)}
                  alt={photo.alt || `Owner photo ${index + 1} of ${street}`}
                  width={photo.width ?? 1600}
                  height={photo.height ?? 900}
                  sizes="(max-width: 660px) 70vw, 280px"
                  loading="lazy"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
