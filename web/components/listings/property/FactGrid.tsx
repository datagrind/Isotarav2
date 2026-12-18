// "Home facts": the public record of the home, in the .pr-stats pattern. Unknown values say so.
import type { Property } from '@/lib/listings/types'
import { countyLabel, formatBaths, formatBeds, formatDate, formatSqft, propertyTypeLabel } from '@/lib/listings/format'

const NONE = 'Not on record'

export function FactGrid({ property }: { property: Property }) {
  const facts: [string, string | null][] = [
    ['Property type', propertyTypeLabel(property.property_type)],
    ['Bedrooms', formatBeds(property.beds)],
    ['Bathrooms', formatBaths(property.baths)],
    ['Living area', formatSqft(property.sqft)],
    ['Lot size', formatSqft(property.lot_sqft)],
    ['Year built', property.year_built === null ? null : String(property.year_built)],
    ['County', countyLabel(property)],
    ['Parcel number', property.apn],
  ]
  return (
    <section className="ls-section" aria-labelledby="ls-facts">
      <h2 id="ls-facts">Home facts</h2>
      <div className="card ls-block">
        <dl className="ls-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={value === null ? 'muted' : undefined}>{value ?? NONE}</dd>
            </div>
          ))}
        </dl>
        <p className="muted ls-source">
          {sourceLine(property)}
        </p>
      </div>
    </section>
  )
}

function sourceLine(property: Property): string {
  if (property.is_sample) return 'Sample data, not a real home.'
  if (property.source === 'overture') return 'Address from open address data. Home facts are not on record yet.'
  if (property.source === 'user') return 'Address added by a member. Home facts are not on record yet.'
  return `From public records, updated ${formatDate(property.source_updated_at ?? property.updated_at)}.`
}
