import type { MetadataRoute } from 'next'
import { absoluteUrl } from '@/lib/listings/urls'

// Share links (/l/…) stay fetchable so social networks can read their cards; they are noindex by meta tag.
// /api holds the address suggestion endpoints: nothing there is a page, and every call reads the address store.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/account', '/claim', '/sign-in', '/sign-up', '/auth', '/search', '/api', '/styleguide'],
    },
    sitemap: absoluteUrl('/sitemap.xml'),
  }
}
