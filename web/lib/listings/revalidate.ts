// Cache revalidation after a write. `affectedPaths` is pure and unit-tested; `revalidateHome`
// applies it with Next.js' `revalidatePath`, loaded lazily so this module imports under plain Node.
//
// Per the Next.js docs for `revalidatePath`: without `type` the path is a literal URL; with `type`
// it is the route FILE path inside `app`, dynamic segments written out and route groups INCLUDED.
// The landing pages live in the `(site)` group (docs/listings/ROUTE_MAP.md), so the patterns below
// start with `/(site)`. If the group is ever renamed, change LANDING_PATTERNS only.
//
// The refresh runs TWICE: at once, and again SECOND_PASS_MS later. Next.js stamps a cached page
// with the time it was stored, not the time its data was read. A page whose regeneration was
// already running when the write happened is therefore stored after the first refresh, with the
// old data, and counts as fresh. The second pass expires that copy, so a page can show the state
// from before a write for at most SECOND_PASS_MS, never for the full hourly period.

import { LANDING_KIND_SLUG } from './config.ts'
import { cityPath, propertyPath, sharePath } from './urls.ts'

export type AffectedPath = { path: string; type?: 'page' | 'layout' }

type HomeRef = { state: string; city_slug: string; address_slug: string }

/** Route-file patterns of the two landing routes (`[[...filters]]` is the optional catch-all). */
export const LANDING_PATTERNS: readonly string[] = [
  `/(site)/[state]/[city]/${LANDING_KIND_SLUG.rent}/[[...filters]]`,
  `/(site)/[state]/[city]/${LANDING_KIND_SLUG.sale}/[[...filters]]`,
]

/** The sitemap index, and every child sitemap (they are route handlers below `/sitemaps`). */
export const SITEMAP_PATHS: readonly AffectedPath[] = [
  { path: '/sitemap.xml' },
  { path: '/sitemaps', type: 'layout' },
]

/** Delay of the second refresh pass. Far longer than a page takes to render. */
export const SECOND_PASS_MS = 4000

/** Every page that shows a home or its listings and must be refreshed after a write. */
export function affectedPaths(home: HomeRef, shortIds: string[] = []): AffectedPath[] {
  const paths: AffectedPath[] = [
    { path: '/' },
    { path: cityPath(home) },
    { path: propertyPath(home) },
    ...[...new Set(shortIds)].map((shortId) => ({ path: sharePath(shortId) })),
    ...LANDING_PATTERNS.map((path) => ({ path, type: 'page' as const })),
    ...SITEMAP_PATHS,
  ]
  return paths
}

/**
 * Server actions and route handlers only. Calls `revalidatePath` for each of `affectedPaths`, now
 * and once more after the response has been sent (see the note at the top of this file).
 */
export async function revalidateHome(home: HomeRef, shortIds: string[] = []): Promise<void> {
  const { revalidatePath } = await import('next/cache')
  const paths = affectedPaths(home, shortIds)
  const refresh = () => {
    for (const { path, type } of paths) {
      if (type) revalidatePath(path, type)
      else revalidatePath(path)
    }
  }
  refresh()
  try {
    const { after } = await import('next/server')
    after(async () => {
      await new Promise((resolve) => setTimeout(resolve, SECOND_PASS_MS))
      refresh()
    })
  } catch {
    // `after` needs a host that keeps the request alive after the response (`waitUntil`). Without
    // one the first pass still ran; only the guard against the regeneration race is missing.
  }
}
