// Cache revalidation after a write. `affectedPaths` is pure and unit-tested; `revalidateHome`
// applies it with Next.js' `revalidatePath`, loaded lazily so this module imports under plain Node.
//
// Per the Next.js docs for `revalidatePath`: without `type` the path is a literal URL; with `type`
// it is the route FILE path inside `app`, dynamic segments written out and route groups INCLUDED.
// The landing pages live in the `(site)` group (docs/listings/ROUTE_MAP.md), so the patterns below
// start with `/(site)`. If the group is ever renamed, change LANDING_PATTERNS only.

import { LANDING_KIND_SLUG } from './config.ts'
import { cityPath, propertyPath, sharePath } from './urls.ts'

export type AffectedPath = { path: string; type?: 'page' | 'layout' }

type HomeRef = { state: string; city_slug: string; address_slug: string }

/** Route-file patterns of the two landing routes (`[[...filters]]` is the optional catch-all). */
export const LANDING_PATTERNS: readonly string[] = [
  `/(site)/[state]/[city]/${LANDING_KIND_SLUG.rent}/[[...filters]]`,
  `/(site)/[state]/[city]/${LANDING_KIND_SLUG.sale}/[[...filters]]`,
]

/** Every page that shows a home or its listings and must be refreshed after a write. */
export function affectedPaths(home: HomeRef, shortIds: string[] = []): AffectedPath[] {
  const paths: AffectedPath[] = [
    { path: '/' },
    { path: cityPath(home) },
    { path: propertyPath(home) },
    ...[...new Set(shortIds)].map((shortId) => ({ path: sharePath(shortId) })),
    ...LANDING_PATTERNS.map((path) => ({ path, type: 'page' as const })),
  ]
  return paths
}

/** Server actions and route handlers only. Calls `revalidatePath` for each of `affectedPaths`. */
export async function revalidateHome(home: HomeRef, shortIds: string[] = []): Promise<void> {
  const { revalidatePath } = await import('next/cache')
  for (const { path, type } of affectedPaths(home, shortIds)) {
    if (type) revalidatePath(path, type)
    else revalidatePath(path)
  }
}
