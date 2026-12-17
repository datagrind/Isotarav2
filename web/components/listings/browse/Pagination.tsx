// Page links: a nav of plain links, so it works without JavaScript. Server component.
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'

/** Page numbers to show: the first, the last and two either side of the current page. */
function visiblePages(page: number, pageCount: number): (number | 'gap')[] {
  const wanted = new Set([1, pageCount, page - 2, page - 1, page, page + 1, page + 2])
  const pages = [...wanted].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b)
  const out: (number | 'gap')[] = []
  pages.forEach((n, index) => {
    if (index > 0 && n - pages[index - 1] > 1) out.push('gap')
    out.push(n)
  })
  return out
}

export function Pagination({
  page,
  pageCount,
  hrefFor,
}: {
  page: number
  pageCount: number
  /** The URL of a page; page 1 should have no `page` parameter. */
  hrefFor: (page: number) => string
}) {
  if (pageCount <= 1) return null
  return (
    <nav className="ls-pagination" aria-label="Pagination">
      <ul>
        {page > 1 && (
          <li>
            <Link href={hrefFor(page - 1)} prefetch={false} aria-label="Previous page">
              <ChevronLeft size={16} aria-hidden="true" />
              <span className="ls-pagination-text">Previous</span>
            </Link>
          </li>
        )}
        {visiblePages(page, pageCount).map((item, index) =>
          item === 'gap' ? (
            <li key={`gap-${index}`} className="ls-pagination-gap" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <Link
                href={hrefFor(item)}
                prefetch={false}
                aria-current={item === page ? 'page' : undefined}
                aria-label={`Page ${item}`}
              >
                {item}
              </Link>
            </li>
          ),
        )}
        {page < pageCount && (
          <li>
            <Link href={hrefFor(page + 1)} prefetch={false} aria-label="Next page">
              <span className="ls-pagination-text">Next</span>
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </li>
        )}
      </ul>
    </nav>
  )
}
