// Metadata for the browse pages. A page's openGraph object REPLACES the root layout's, so every
// field is set here, once, for every page that uses it.
import type { Metadata } from 'next'
import { absoluteUrl } from '@/lib/listings/urls'

export function pageMetadata(input: {
  title: string
  description: string
  /** A site path, with the query string when the canonical has one. */
  path: string
  noindex?: boolean
}): Metadata {
  const { title, description, path, noindex } = input
  const images = [{ url: '/og-default.png', width: 1200, height: 630, alt: 'Isotara' }]
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title,
      description,
      url: absoluteUrl(path),
      siteName: 'Isotara',
      type: 'website',
      locale: 'en_US',
      images,
    },
    twitter: { card: 'summary_large_image', title, description, images: ['/og-default.png'] },
  }
}
