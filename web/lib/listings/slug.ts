// Slugs and short ids. Pure functions (newShortId reads the platform random source).
// `slugify` must stay identical to the SQL function of the same rule in the database.

import { RESERVED_ADDRESS_SLUGS } from './config.ts'

/**
 * Accents folded (NFKD, combining marks dropped: "Cañada" reads as "Canada"), lower case, every
 * run of characters outside a-z and 0-9 becomes one hyphen, hyphens trimmed from both ends.
 * The same rule as `listings.slugify()` in the first migration.
 */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** The address part of a property URL. Throws when no usable slug can be made. */
export function addressSlug(addressLine: string, unit?: string | null): string {
  const slug = slugify(unit ? `${addressLine} ${unit}` : addressLine)
  if (!slug) throw new Error(`Cannot make an address slug from "${addressLine}": it has no letters or digits.`)
  if (RESERVED_ADDRESS_SLUGS.includes(slug)) {
    throw new Error(`Cannot use "${slug}" as an address slug: it is reserved for landing pages.`)
  }
  return slug
}

/** `base` when free, else `base-2`, `base-3`, … */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}

export function citySlug(city: string): string {
  return slugify(city)
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** Largest multiple of 36 that fits in a byte; bytes at or above it are discarded so no character is favoured. */
const LIMIT = 256 - (256 % ALPHABET.length)

/** 8 random characters from `[a-z0-9]`, drawn without modulo bias. */
export function newShortId(): string {
  let out = ''
  while (out.length < 8) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    for (const byte of bytes) {
      if (byte >= LIMIT) continue
      out += ALPHABET[byte % ALPHABET.length]
      if (out.length === 8) break
    }
  }
  return out
}

export function isShortId(value: string): boolean {
  return /^[a-z0-9]{8}$/.test(value)
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
