// The photos of a listing (or of a verified owner). The lead image is the page's one eagerly
// loaded image; further photos sit in a CSS scroll-snap strip that needs no JavaScript.
// With no real photo the illustrated cover is shown and labelled as an illustration.
import Image from 'next/image'
import type { ListingPhoto } from '@/lib/listings/types'
import { coverPath, photoUrl } from '@/lib/listings/urls'

const HERO_SIZES = '(max-width: 1180px) 100vw, 1180px'
const THUMB_SIZES = '(max-width: 660px) 70vw, 280px'

export function PhotoGallery({
  photos,
  propertyId,
  street,
}: {
  photos: ListingPhoto[]
  propertyId: string
  street: string
}) {
  if (photos.length === 0) {
    return (
      <figure className="ls-gallery">
        <div className="ls-hero-box">
          <Image
            className="pr-hero ls-hero"
            src={coverPath(propertyId)}
            alt="Illustration, not a photo of this home"
            width={762}
            height={328}
            sizes={HERO_SIZES}
            preload
            loading="eager"
            fetchPriority="high"
          />
          <span className="ls-cover-label">Illustration</span>
        </div>
        <figcaption className="muted">Illustration, not a photo of this home</figcaption>
      </figure>
    )
  }
  const [lead, ...rest] = photos
  return (
    <section className="ls-gallery" aria-label={`Photos of ${street}`}>
      <Image
        className="pr-hero ls-hero"
        src={photoUrl(lead.storage_path)}
        alt={lead.alt || `Photo of ${street}`}
        width={lead.width ?? 1600}
        height={lead.height ?? 900}
        sizes={HERO_SIZES}
        preload
        loading="eager"
        fetchPriority="high"
      />
      {rest.length > 0 && (
        <ul className="ls-strip" tabIndex={0} aria-label={`More photos of ${street}`}>
          {rest.map((photo, index) => (
            <li key={photo.id}>
              <Image
                src={photoUrl(photo.storage_path)}
                alt={photo.alt || `Photo ${index + 2} of ${street}`}
                width={photo.width ?? 1600}
                height={photo.height ?? 900}
                sizes={THUMB_SIZES}
                loading="lazy"
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
