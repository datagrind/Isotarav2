// "List your home free": what a listing includes, what it costs (nothing), how long it stays up,
// and where Isotara Listings is live. Static, revalidated hourly, indexable.
import type { Metadata } from 'next'
import Link from 'next/link'
import { CalendarClock, Camera, Home, Mail, Tag, Wallet } from 'lucide-react'
import { activeCities, settle } from '@/components/listings/browse/data'
import { pageMetadata } from '@/components/listings/browse/meta'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import Neighborhood from '@/components/site/Neighborhood'
import { LISTING_TTL_DAYS, MAX_PHOTOS } from '@/lib/listings/config'
import { breadcrumbJsonLd } from '@/lib/listings/jsonld'
import type { Market } from '@/lib/listings/types'
import { cityPath, isotaraPublishPath, newListingPath, postPath } from '@/lib/listings/urls'

export const revalidate = 3600

export const metadata: Metadata = pageMetadata({
  title: 'List your home free: rentals and homes for sale by owner',
  description:
    'Post a rental or a home for sale by owner on Isotara for free. Add photos, a price and a description. Your contact details are shown only when a visitor asks for them.',
  path: postPath,
})

const INCLUDES = [
  { icon: Camera, title: 'Photos', text: `Up to ${MAX_PHOTOS} photos of your own, added right after you post.` },
  { icon: Tag, title: 'Price and details', text: 'Your price, bedrooms, bathrooms, living area and the date it is available.' },
  { icon: Home, title: 'A page for the address', text: 'Every home has its own public page. Your listing appears on it and in search.' },
  { icon: Mail, title: 'Contact on request', text: 'Your email and phone are shown only when a visitor asks for them, never in the page itself.' },
]

export default async function PostPage() {
  const cities = await settle(() => activeCities(), [] as Market[])

  return (
    <div className="ls-container ls-page">
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'List your home', path: postPath }])} />
      <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'List your home' }]} />

      <section className="welcome ls-hero" aria-label="List your home">
        <Neighborhood />
        <div>
          <div className="date">
            <Wallet size={15} aria-hidden="true" />
            Free for owners
          </div>
          <h1>List your home free</h1>
          <p>Rent it out or sell it yourself, in a few minutes.</p>
          <div className="actions">
            <Link className="btn primary" href={newListingPath}>
              Start your listing
            </Link>
          </div>
        </div>
      </section>

      <div className="ls-post-body">
        <section className="ls-section" aria-labelledby="includes-title">
          <h2 id="includes-title">What a listing includes</h2>
          <ul className="ls-feature-list">
            {INCLUDES.map(({ icon: Icon, title, text }) => (
              <li className="card" key={title}>
                <Icon size={22} aria-hidden="true" />
                <h3>{title}</h3>
                <p className="muted">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="ls-section" aria-labelledby="terms-title">
          <h2 id="terms-title">How it works</h2>
          <div className="card ls-panel">
            <ul className="ls-list">
              <li>
                <strong>It is free.</strong> There is no fee to post, renew or edit a listing.
              </li>
              <li>
                <strong>It stays up for {LISTING_TTL_DAYS} days.</strong> Renew it from your account whenever you like to keep it up for
                another {LISTING_TTL_DAYS} days. You can pause or close it at any time.
              </li>
              <li>
                <strong>Rent or sale.</strong> Choose whether you are renting the home out or selling it yourself, then set your monthly
                rent or asking price.
              </li>
              <li>
                <strong>You need an account.</strong> It takes a minute to create one, and you will be asked to sign in or sign up when
                you start.
              </li>
            </ul>
          </div>
        </section>

        <section className="ls-section" aria-labelledby="where-title">
          <h2 id="where-title">Where Isotara Listings is live</h2>
          {cities.length > 0 ? (
            <>
              <p className="ls-lede">Isotara Listings is live in these cities for now. Listings must be at an address in one of them.</p>
              <ul className="ls-row ls-city-list">
                {cities.map((market) => (
                  <li key={`${market.state}-${market.city_slug}`}>
                    <Link className="btn" href={cityPath(market)}>
                      {market.city}, {market.state}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="ls-lede">We are opening city by city. Start a listing to see where Isotara Listings is live.</p>
          )}
        </section>

        <section className="ls-section" aria-labelledby="isotara-title">
          <h2 id="isotara-title">Already manage rentals in Isotara?</h2>
          <div className="card ls-panel">
            <p>If your rentals are managed in your Isotara workspace, you can make one public without filling in a form.</p>
            <div className="actions">
              <Link className="btn" href={isotaraPublishPath}>
                Publish them in one step
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
