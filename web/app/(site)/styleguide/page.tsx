// A living style guide: every ported pattern and shared component on one page.
import type { Metadata } from 'next'
import { CalendarDays, Download, Plus, Search, Trash2 } from 'lucide-react'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import Neighborhood from '@/components/site/Neighborhood'
import { ListingCard } from '@/components/site/ListingCard'
import { PropertyCard, type PropertyCardData } from '@/components/site/PropertyCard'
import { Avatar, Empty, Header } from '@/components/ui/ui'
import type { PublicListing } from '@/lib/listings/types'
import { searchPath } from '@/lib/listings/urls'
import { ModalDemo, ToastDemo } from './Demo'

export const metadata: Metadata = {
  title: 'Style guide',
  robots: { index: false, follow: false },
}

const homes: PropertyCardData[] = [
  {
    id: 'demo-home-a',
    state: 'CA',
    city: 'Citrus Heights',
    city_slug: 'citrus-heights',
    zip: '95610',
    address_line: '7421 Quillfeather Way',
    unit: null,
    address_slug: '7421-quillfeather-way',
    beds: 3,
    baths: 2,
    sqft: 1480,
    property_type: 'single_family',
    is_sample: true,
  },
  {
    id: 'demo-home-b',
    state: 'CA',
    city: 'Citrus Heights',
    city_slug: 'citrus-heights',
    zip: '95610',
    address_line: '7310 Lanternmoss Court',
    unit: 'Unit B',
    address_slug: '7310-lanternmoss-court-unit-b',
    beds: 2,
    baths: 1.5,
    sqft: null,
    property_type: 'townhouse',
    is_sample: false,
  },
]

const base: PublicListing = {
  id: 'demo-listing',
  short_id: 'k3x9q2ab',
  property_id: 'demo-home-a',
  kind: 'rent',
  price_cents: 215000,
  beds: 3,
  baths: 2,
  sqft: 1480,
  unit_label: null,
  title: 'Bright three-bedroom near the park',
  description: '',
  available_on: null,
  source: 'user',
  published_at: '2026-12-01T00:00:00Z',
  expires_at: '2027-01-30T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  state: 'CA',
  city: 'Citrus Heights',
  city_slug: 'citrus-heights',
  zip: '95610',
  address_line: '7421 Quillfeather Way',
  unit: null,
  address_slug: '7421-quillfeather-way',
  property_type: 'single_family',
  year_built: 1986,
  is_sample: true,
  cover_path: null,
  photo_count: 0,
}
const listings: PublicListing[] = [
  base,
  {
    ...base,
    id: 'demo-listing-2',
    short_id: 'p7d2m4xz',
    property_id: 'demo-home-b',
    kind: 'sale',
    price_cents: 48900000,
    beds: 2,
    baths: 1.5,
    sqft: 1210,
    address_line: '7310 Lanternmoss Court',
    unit: 'Unit B',
    address_slug: '7310-lanternmoss-court-unit-b',
    city: 'Citrus Heights',
    city_slug: 'citrus-heights',
    zip: '95610',
    is_sample: false,
  },
  {
    ...base,
    id: 'demo-listing-3',
    short_id: 'c5n8w1qe',
    property_id: 'demo-home-c',
    price_cents: 168000,
    beds: 0,
    baths: 1,
    sqft: 540,
    address_line: '7702 Thistledown Loop',
    address_slug: '7702-thistledown-loop',
    city: 'Citrus Heights',
    city_slug: 'citrus-heights',
    zip: '95610',
    is_sample: false,
  },
]

const tokens = [
  ['--ink', 'Text'],
  ['--green', 'Actions, links'],
  ['--muted', 'Secondary text'],
  ['--line', 'Borders'],
  ['--soft', 'Hover surface'],
  ['--red', 'Errors'],
  ['--canvas', 'Page background'],
  ['--pine', 'Header, footer, brand'],
] as const

export default function StyleGuidePage() {
  return (
    <div className="ls-container ls-page">
      <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Style guide' }]} />
      <Header title="Style guide" subtitle="The Isotara design system as Listings uses it. Not indexed.">
        <a className="btn" href="#cards">
          <Download />
          Jump to cards
        </a>
      </Header>

      <section className="ls-section" aria-labelledby="sg-colour">
        <h2 id="sg-colour">Colour tokens</h2>
        <div className="ls-swatches">
          {tokens.map(([name, use]) => (
            <div className="ls-swatch" key={name}>
              <i style={{ background: `var(${name})` }} />
              <b>{name}</b>
              {use}
            </div>
          ))}
          <div className="ls-swatch">
            <i style={{ fontFamily: 'var(--display)', fontSize: 28, lineHeight: '34px', paddingLeft: 10 }}>Aa</i>
            <b>--display</b>
            Newsreader
          </div>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-type">
        <h2 id="sg-type">Typography</h2>
        <div className="card ls-demo stack">
          <p className="ls-specimen">Display: Newsreader, for page titles</p>
          <h3>Heading three, DM Sans 650</h3>
          <h4>Heading four, DM Sans 650</h4>
          <p>
            Body text is DM Sans at 14px. Home facts come from public records, so the page says where a number comes
            from and what is missing.
          </p>
          <p className="muted">Muted text carries addresses, captions and help.</p>
          <a href="#sg-type">An inline link is pine green and underlined</a>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-buttons">
        <h2 id="sg-buttons">Buttons</h2>
        <div className="card ls-demo ls-row">
          <button type="button" className="btn">
            Default
          </button>
          <button type="button" className="btn primary">
            <Plus />
            Primary
          </button>
          <button type="button" className="btn danger">
            <Trash2 />
            Danger
          </button>
          <button type="button" className="btn" disabled>
            Disabled
          </button>
          <a className="btn primary" href="#sg-buttons">
            Link styled as a button
          </a>
          <button type="button" className="icon-btn" aria-label="Search">
            <Search />
          </button>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-pills">
        <h2 id="sg-pills">Pills</h2>
        <div className="card ls-demo ls-row">
          <span className="pill green">For rent</span>
          <span className="pill ls-sale">For sale</span>
          <span className="pill">Sample data</span>
          <span className="pill amber">Pending verification</span>
          <span className="pill red">Rejected</span>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-forms">
        <h2 id="sg-forms">Form conventions</h2>
        <div className="card ls-demo stack">
          <div className="fields">
            <label className="field">
              Street address
              <input autoComplete="street-address" placeholder="7421 Quillfeather Way" />
            </label>
            <label className="field">
              Monthly rent
              <input inputMode="numeric" placeholder="2,150" />
            </label>
            <label className="field">
              Bedrooms
              <select defaultValue="2">
                <option value="0">Studio</option>
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
              </select>
            </label>
            <label className="field">
              Available on
              <input type="date" />
            </label>
          </div>
          <label className="field">
            Description
            <textarea />
            <span className="muted">Up to 5,000 characters.</span>
          </label>
          <p className="error" role="alert">
            Enter a monthly rent between $1 and $999,999,999.
          </p>
          <div className="actions">
            <button type="button" className="btn primary">
              Publish listing
            </button>
            <button type="button" className="btn" disabled>
              Saving…
            </button>
          </div>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-header">
        <h2 id="sg-header">Header</h2>
        <p className="ls-lede">
          The title block at the top of this page is the Header component: the page&apos;s one h1, a muted subtitle and an
          actions slot that wraps on narrow screens.
        </p>
      </section>

      <section className="ls-section" aria-labelledby="sg-empty">
        <h2 id="sg-empty">Empty</h2>
        <div className="card">
          <Empty title="No homes match" detail="Try a wider price range or fewer filters." />
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-avatar">
        <h2 id="sg-avatar">Avatar</h2>
        <div className="card ls-demo ls-row">
          <Avatar name="Maya Okafor" />
          <Avatar name="Sam Lindqvist" />
          <Avatar name="Rosa Delgado" />
          <Avatar name="Theo Park" />
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-overlays">
        <h2 id="sg-overlays">Modal and Toast</h2>
        <div className="card ls-demo ls-row">
          <ModalDemo />
          <ToastDemo />
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-crumbs">
        <h2 id="sg-crumbs">Breadcrumbs</h2>
        <div className="card ls-demo">
          <Breadcrumbs
            items={[
              { label: 'Home', href: '/' },
              { label: 'California', href: '/ca' },
              { label: 'Citrus Heights', href: '/ca/citrus-heights' },
              { label: '7421 Quillfeather Way' },
            ]}
          />
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-switch">
        <h2 id="sg-switch">Segmented control</h2>
        <div className="card ls-demo">
          <div className="ls-switch" role="group" aria-label="Listing type">
            <a href={searchPath({ kind: 'rent' })} aria-current="page">
              Rent
            </a>
            <a href={searchPath({ kind: 'sale' })}>Buy</a>
          </div>
        </div>
      </section>

      <section className="ls-section" aria-labelledby="sg-welcome">
        <h2 id="sg-welcome">Welcome banner and neighborhood scene</h2>
        <section className="welcome">
          <Neighborhood />
          <div>
            <div className="date">
              <CalendarDays size={15} />
              Free for owners and renters
            </div>
            <h3 className="ls-h1">Find your next home</h3>
            <p>Rentals and homes for sale by owner, with a public page for every address.</p>
          </div>
        </section>
      </section>

      <section className="ls-section" aria-labelledby="sg-facts">
        <h2 id="sg-facts">Fact row</h2>
        <div className="card ls-demo">
          <div className="pr-stats">
            <div>
              Beds<strong>3</strong>
            </div>
            <div>
              Baths<strong>2</strong>
            </div>
            <div>
              Living area<strong>1,480 sq ft</strong>
            </div>
            <div>
              Year built<strong>1986</strong>
            </div>
          </div>
        </div>
      </section>

      <section className="ls-section" id="cards" aria-labelledby="sg-cards">
        <h2 id="sg-cards">Property cards</h2>
        <div className="pr-grid">
          {homes.map((home) => (
            <PropertyCard key={home.id} property={home} />
          ))}
        </div>
        <h2 id="sg-listing-cards">Listing cards</h2>
        <div className="pr-grid">
          {listings.map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      </section>
    </div>
  )
}
