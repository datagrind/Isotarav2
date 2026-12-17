// A grid of listing cards (the .ls-cards columns). Server component.
import { ListingCard } from '@/components/site/ListingCard'
import type { PublicListing } from '@/lib/listings/types'

/** `priorityCount` cards from the start get the eager, high-priority image (the first row). */
export function ListingGrid({ listings, priorityCount = 0 }: { listings: PublicListing[]; priorityCount?: number }) {
  return (
    <div className="ls-cards">
      {listings.map((listing, index) => (
        <ListingCard key={listing.id} listing={listing} priority={index < priorityCount} />
      ))}
    </div>
  )
}
