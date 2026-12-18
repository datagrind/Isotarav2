// A list of links to landing pages, with how many listings each has. Server component.
import Link from 'next/link'
import { landingHeading } from '@/lib/listings/landing'
import type { LandingCombo } from '@/lib/listings/types'
import { landingPath } from '@/lib/listings/urls'
import { plural } from '@/lib/listings/format'

/** Any object with a city's name, state and slug. */
type CityName = { city: string; city_slug: string; state: string }

export function LandingLinks({
  market,
  items,
  label,
}: {
  /** The city of every item that does not carry its own. */
  market?: CityName
  items: { combo: LandingCombo; count?: number; market?: CityName }[]
  /** Names the list for assistive technology. */
  label: string
}) {
  if (items.length === 0) return null
  return (
    <ul className="ls-links" aria-label={label}>
      {items.map((item) => {
        const city = item.market ?? market
        if (!city) return null
        return (
          <li key={landingPath(city, item.combo)}>
            <Link href={landingPath(city, item.combo)} prefetch={false}>
              {landingHeading(item.combo, city)}
              {item.count !== undefined && <small>{plural(item.count, 'listing')}</small>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
