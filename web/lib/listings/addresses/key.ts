// The address key: an address slug with common words shortened, so that "7501 Sunrise Boulevard"
// and "7501 Sunrise Blvd" name the same home. One table of word pairs (word-pairs.json) drives
// three implementations that must stay equal: this one (the site and the build script), the
// Postgres function listings.address_key(), and any other. tests/fixtures/address-keys.json holds
// the cases they all pass. Rule: docs/listings/ADDRESS_FILES.md section 5.5.

import pairs from './word-pairs.json' with { type: 'json' }
import { slugify } from '../slug.ts'

const WORDS: ReadonlyMap<string, string> = new Map(Object.entries(pairs))

/** Every hyphen-separated part of `slug` that is a source word becomes its short form. */
export function addressKey(slug: string): string {
  if (slug === '') return ''
  return slug
    .split('-')
    .map((part) => WORDS.get(part) ?? part)
    .join('-')
}

/** The key of free text: `addressKey(slugify(text))`. */
export function addressKeyOf(text: string): string {
  return addressKey(slugify(text))
}

/** The word pairs, for code that has to repeat the rule elsewhere (tests of the SQL function). */
export function wordPairs(): ReadonlyMap<string, string> {
  return WORDS
}
