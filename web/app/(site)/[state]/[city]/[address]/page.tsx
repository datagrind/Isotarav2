// The canonical public page of a home: /{state}/{city}/{address-slug}. Static, regenerated hourly.
// A home with a row renders in full. Another spelling of an address that has a row redirects (308) to
// the row's URL. An address that only the address files know renders as a bare page.
import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import { cache } from 'react'
import { BareAddressView } from '@/components/listings/property/BareAddressView'
import { PropertyView } from '@/components/listings/property/PropertyView'
import { bareMetadata, describeProperty, propertyRobots, propertyTitle, shareImage } from '@/components/listings/property/metadata'
import { formatStreet } from '@/lib/listings/format'
import { resolvePropertyPage } from '@/lib/listings/property-page'
import { sitemapEntries } from '@/lib/listings/queries'
import { propertyPath } from '@/lib/listings/urls'

export const revalidate = 3600
export const dynamicParams = true

type Params = { state: string; city: string; address: string }

const load = cache(resolvePropertyPage)

export async function generateStaticParams(): Promise<Params[]> {
  try {
    const rows = await sitemapEntries({ hasListing: true, includeSample: true, offset: 0, limit: 500 })
    return rows.map((row) => ({ state: row.state.toLowerCase(), city: row.city_slug, address: row.address_slug }))
  } catch {
    return []
  }
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { state, city, address } = await params
  const page = await load(state, city, address)
  if (!page) return {}
  if (page.kind === 'redirect') permanentRedirect(page.path)
  if (page.kind === 'bare') return bareMetadata(page.hit)
  const { data } = page
  const { property } = data
  const listing = data.listings[0]
  const title = propertyTitle(property, listing)
  const description = describeProperty(data, listing)
  const photos = listing?.photos.length ? listing.photos : listing ? [] : (data.ownerDetails?.photos ?? [])
  const image = shareImage(photos, formatStreet(property))
  const path = propertyPath(property)
  return {
    title,
    description,
    alternates: { canonical: path },
    robots: propertyRobots(data),
    openGraph: {
      title,
      description,
      url: path,
      siteName: 'Isotara',
      type: 'website',
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}

export default async function PropertyPage({ params }: { params: Promise<Params> }) {
  const { state, city, address } = await params
  const page = await load(state, city, address)
  if (!page) notFound()
  if (page.kind === 'redirect') permanentRedirect(page.path)
  if (page.kind === 'bare') return <BareAddressView hit={page.hit} />
  return <PropertyView data={page.data} />
}
