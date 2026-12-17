// The 404 page. It sits outside the (site) group, so it draws the header and footer itself.
import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'
import { Empty, Header } from '@/components/ui/ui'
import { searchPath } from '@/lib/listings/urls'

export const metadata: Metadata = { title: 'Page not found', robots: { index: false, follow: true } }

export default function NotFound() {
  return (
    <>
      <a className="ls-skip" href="#main">
        Skip to main content
      </a>
      <SiteHeader />
      <main id="main">
        <div className="ls-container narrow ls-page">
          <Header title="Page not found" subtitle="The link may be old, or the home may no longer be listed." />
          <div className="card">
            <Empty title="We could not find that page" detail="Try the search, or start from the home page." />
            <div className="actions ls-notfound-actions">
              <Link className="btn primary" href="/">
                Go to the home page
              </Link>
              <Link className="btn" href={searchPath()}>
                Search homes
              </Link>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  )
}
