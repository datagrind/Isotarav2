import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import '@/styles/style.css'
import '@/styles/shell.css'
import '@/styles/motion.css'
import '@/styles/overview.css'
import '@/styles/property.css'
import '@/styles/neighborhood.css'
import '@/styles/listings-site.css'
import '@/styles/listings-property.css'
import '@/styles/listings-browse.css'
import '@/styles/listings-account.css'
import '@/styles/listings-post.css'
import { SITE_DESCRIPTION, siteUrl } from '@/lib/listings/config'

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: 'Isotara — free rental and for-sale-by-owner listings', template: '%s | Isotara' },
  description: SITE_DESCRIPTION,
  applicationName: 'Isotara',
  openGraph: {
    siteName: 'Isotara',
    type: 'website',
    locale: 'en_US',
    // /og-default.png is added by a later task.
    images: [{ url: '/og-default.png', width: 1200, height: 630, alt: 'Isotara' }],
  },
  twitter: { card: 'summary_large_image' },
  // The Search Console meta tag, on every page, only when configured.
  ...(process.env.GOOGLE_SITE_VERIFICATION
    ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION } }
    : {}),
}

export const viewport: Viewport = { themeColor: '#153e34' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="ls-site">{children}</body>
    </html>
  )
}
