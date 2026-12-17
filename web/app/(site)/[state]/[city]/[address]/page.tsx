// The canonical public page of a home: /{state}/{city}/{address-slug}. Static, regenerated hourly.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { PropertyView } from '@/components/listings/property/PropertyView'
import { describeProperty, propertyRobots, shareImage } from '@/components/listings/property/metadata'
import { formatCityLine, formatPrice, formatStreet, kindLabel } from '@/lib/listings/format'
import { getPropertyPageData, sitemapEntries } from '@/lib/listings/queries'
import { propertyPath } from '@/lib/listings/urls'

export const revalidate = 3600
export const dynamicParams = true

type Params = { state: string; city: string; address: string }

const load = cache(async (state: string, city: string, address: string) => {
  if (state !== state.toLowerCase()) return null
  return getPropertyPageData(state, city, address)
})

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
  const data = await load(state, city, address)
  if (!data) return {}
  const { property } = data
  const listing = data.listings[0]
  const place = `${formatStreet(property)}, ${formatCityLine(property)}`
  const title = listing
    ? `${place} · ${kindLabel(listing.kind)} ${formatPrice(listing.price_cents, listing.kind)}`
    : `${place} · Home facts and sale history`
  const description = describeProperty(data, listing)
  const photos = listing?.photos.length ? listing.photos : listing ? [] : (data.ownerDetails?.photos ?? [])
  const image = shareImage(photos, formatStreet(property))
  const path = propertyPath(property)
  return {
    title,
    description,
    alternates: { canonical: path },
    robots: propertyRobots(property, Boolean(listing)),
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
  const data = await load(state, city, address)
  if (!data) notFound()
  return <PropertyView data={data} />
}
