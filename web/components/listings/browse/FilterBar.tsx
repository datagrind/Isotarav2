// The search filters: a GET form built from the legacy field styles. Works without JavaScript;
// the fields keep the values that were submitted. Server component.
import Link from 'next/link'
import { Search } from 'lucide-react'
import { AddressSuggest } from '@/components/listings/browse/AddressSuggest'
import { searchPath } from '@/lib/listings/urls'

export type FilterValues = {
  kind: 'rent' | 'sale'
  city: string
  min: string
  max: string
  beds: string
  baths: string
  q: string
}

const BEDS = [
  ['', 'Any'],
  ['0', 'Studio'],
  ['1', '1'],
  ['2', '2'],
  ['3', '3'],
  ['4', '4+'],
] as const
const BATHS = [
  ['', 'Any'],
  ['1', '1+'],
  ['1.5', '1.5+'],
  ['2', '2+'],
  ['3', '3+'],
] as const

export function FilterBar({ values, focusAddress = false }: { values: FilterValues; focusAddress?: boolean }) {
  return (
    <form className="card ls-filters" action="/search" method="get" role="search" aria-label="Search listings">
      <div className="ls-filter-top">
        <div className="ls-switch" role="radiogroup" aria-label="Rent or buy">
          <label>
            <input type="radio" name="kind" value="rent" defaultChecked={values.kind === 'rent'} />
            Rent
          </label>
          <label>
            <input type="radio" name="kind" value="sale" defaultChecked={values.kind === 'sale'} />
            Buy
          </label>
        </div>
      </div>
      <div className="ls-filter-grid">
        <label className="field">
          City or ZIP
          <input name="city" type="text" defaultValue={values.city} placeholder="San Diego, CA or 92101" autoComplete="off" maxLength={60} />
        </label>
        <label className="field">
          Min price ($)
          <input name="min" type="text" inputMode="numeric" defaultValue={values.min} placeholder="No minimum" autoComplete="off" maxLength={12} />
        </label>
        <label className="field">
          Max price ($)
          <input name="max" type="text" inputMode="numeric" defaultValue={values.max} placeholder="No maximum" autoComplete="off" maxLength={12} />
        </label>
        <label className="field">
          Bedrooms
          <select name="beds" defaultValue={values.beds}>
            {BEDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Bathrooms
          <select name="baths" defaultValue={values.baths}>
            {BATHS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="field ls-filter-address">
          <label htmlFor="address">Street address</label>
          <span className="pr-search">
            <Search size={17} aria-hidden="true" />
            <AddressSuggest
              id="address"
              name="q"
              type="search"
              defaultValue={values.q}
              placeholder="7501 Sunrise Blvd"
              autoComplete="off"
              maxLength={100}
              autoFocus={focusAddress}
              placeFrom={{ field: 'city' }}
            />
          </span>
        </div>
      </div>
      <div className="actions">
        <button type="submit" className="btn primary">
          <Search size={17} aria-hidden="true" />
          Search
        </button>
        <Link className="btn" href={searchPath()} prefetch={false}>
          Clear
        </Link>
      </div>
    </form>
  )
}
