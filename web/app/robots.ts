import type { MetadataRoute } from 'next'
import { absoluteUrl } from '@/lib/listings/urls'

// Share links (/l/…) stay fetchable so social networks can read their cards; they are noindex by meta tag.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/account', '/claim', '/sign-in', '/sign-up', '/auth', '/search', '/styleguide'],
    },
    sitemap: absoluteUrl('/sitemap.xml'),
  }
}
