// The share link of one listing: /l/{shortId}. Shows the home's page with that listing first.
// Not indexed: its canonical is the property page.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { PropertyView } from '@/components/listings/property/PropertyView'
import { shareImage } from '@/components/listings/property/metadata'
import { formatHomeSummary, formatPrice, formatStreet } from '@/lib/listings/format'
import { getListingByShortId, getPropertyPageData } from '@/lib/listings/queries'
import { isShortId } from '@/lib/listings/slug'
import { absoluteUrl, propertyPath, sharePath } from '@/lib/listings/urls'

export const revalidate = 3600
export const dynamicParams = true

export function generateStaticParams(): { shortId: string }[] {
  return []
}

const load = cache(async (shortId: string) => {
  if (!isShortId(shortId)) return null
  const listing = await getListingByShortId(shortId)
  if (!listing) return null
  const data = await getPropertyPageData(listing.state.toLowerCase(), listing.city_slug, listing.address_slug)
  if (!data) return null
  return { listing, data }
})

export async function generateMetadata({ params }: { params: Promise<{ shortId: string }> }): Promise<Metadata> {
  const { shortId } = await params
  const found = await load(shortId)
  if (!found) return {}
  const { listing, data } = found
  const street = formatStreet(data.property)
  const price = formatPrice(listing.price_cents, listing.kind)
  const title = `${listing.title} · ${price}`
  const text = listing.description.replace(/\s+/g, ' ').trim()
  const description = text
    ? text.length > 200
      ? `${text.slice(0, 197).trimEnd()}…`
      : text
    : `${street}, ${data.property.city}, ${data.property.state}. ${formatHomeSummary(listing)}`.trim()
  const image = shareImage(listing.photos, street)
  return {
    title,
    description,
    alternates: { canonical: propertyPath(data.property) },
    robots: { index: false, follow: true },
    openGraph: {
      title,
      description,
      url: absoluteUrl(sharePath(shortId)),
      siteName: 'Isotara',
      type: 'website',
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}

export default async function SharePage({ params }: { params: Promise<{ shortId: string }> }) {
  const { shortId } = await params
  const found = await load(shortId)
  if (!found) notFound()
  return <PropertyView data={found.data} focusShortId={shortId} />
}
