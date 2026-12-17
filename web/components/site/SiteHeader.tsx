// The public site header. A server component with plain links, so every control works without
// JavaScript. Three links and two actions wrap onto a second row on narrow screens instead of
// hiding behind a menu button, so there is nothing to script.
import Link from 'next/link'
import { Brand } from '@/components/ui/Brand'
import { postPath, searchPath } from '@/lib/listings/urls'
import { AccountLink } from './AccountLink'

export function SiteHeader() {
  return (
    <header className="ls-header">
      <div className="ls-container ls-header-inner">
        <Brand href="/" />
        <nav className="ls-nav" aria-label="Primary">
          <ul>
            <li>
              <Link className="ls-navlink" href={searchPath({ kind: 'rent' })}>
                Rent
              </Link>
            </li>
            <li>
              <Link className="ls-navlink" href={searchPath({ kind: 'sale' })}>
                Buy
              </Link>
            </li>
          </ul>
        </nav>
        <div className="ls-header-end">
          <Link className="btn primary" href={postPath}>
            List your home free
          </Link>
          <AccountLink />
        </div>
      </div>
    </header>
  )
}
