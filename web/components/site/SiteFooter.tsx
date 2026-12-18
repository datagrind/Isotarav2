// The public site footer. Server component.
import Link from 'next/link'
import { Brand } from '@/components/ui/Brand'
import { SITE_DESCRIPTION } from '@/lib/listings/config'
import { dataSourcesPath, postPath, searchPath, signInPath } from '@/lib/listings/urls'

export function SiteFooter({ cityLinks }: { cityLinks?: { href: string; label: string }[] }) {
  return (
    <footer className="ls-footer">
      <div className="ls-container ls-footer-inner">
        <div className="ls-footer-about">
          <Brand />
          <p>{SITE_DESCRIPTION}</p>
        </div>
        <nav aria-label="Footer">
          <h2 className="ls-footer-title">Isotara</h2>
          <ul>
            <li>
              <Link href={searchPath({ kind: 'rent' })}>Search rentals</Link>
            </li>
            <li>
              <Link href={searchPath({ kind: 'sale' })}>Search homes for sale</Link>
            </li>
            <li>
              <Link href={postPath}>List your home free</Link>
            </li>
            <li>
              <Link href={dataSourcesPath}>Data sources</Link>
            </li>
            <li>
              <Link href={signInPath()} prefetch={false}>
                Sign in
              </Link>
            </li>
          </ul>
        </nav>
        {cityLinks && cityLinks.length > 0 && (
          <nav aria-label="Browse by city">
            <h2 className="ls-footer-title">Browse by city</h2>
            <ul>
              {cityLinks.map((city) => (
                <li key={city.href}>
                  <Link href={city.href}>{city.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <p className="ls-footer-note">
          Addresses come from open address data and home facts from public records. Isotara does not use MLS data.
        </p>
      </div>
    </footer>
  )
}
