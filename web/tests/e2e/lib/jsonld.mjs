// checkJsonLd: structured-data rules for every JSON-LD block a page serves.
// Types and required properties are taken from lib/listings/jsonld.ts and its unit test.
// Pure: blocks in (raw strings or parsed values), results out ({ code, ok, label, detail }).

export const SCHEMA_CONTEXT = 'https://schema.org'

/** Top-level types the site may emit. */
export const TOP_LEVEL_TYPES = [
  'Organization',
  'WebSite',
  'BreadcrumbList',
  'ItemList',
  'RealEstateListing',
  // Homes (residenceType in lib/listings/jsonld.ts)
  'SingleFamilyResidence',
  'Apartment',
  'House',
  'Accommodation',
  'Place',
]
const RESIDENCE_TYPES = ['SingleFamilyResidence', 'Apartment', 'House', 'Accommodation', 'Place']

/** Types that may be nested inside a top-level one. */
const NESTED_TYPES = ['ListItem', 'PostalAddress', 'GeoCoordinates', 'QuantitativeValue', 'Offer', 'UnitPriceSpecification']

/** Properties each type must carry (a non-empty value). */
export const REQUIRED = {
  Organization: ['name', 'url'],
  WebSite: ['name', 'url'],
  BreadcrumbList: ['itemListElement'],
  ItemList: ['name', 'url', 'numberOfItems'],
  ListItem: ['position', 'name'],
  PostalAddress: ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode'],
  GeoCoordinates: ['latitude', 'longitude'],
  QuantitativeValue: ['value', 'unitCode'],
  Offer: ['price', 'priceCurrency'],
  UnitPriceSpecification: ['price', 'priceCurrency', 'unitCode'],
  RealEstateListing: ['name', 'url', 'offers', 'about'],
  ...Object.fromEntries(RESIDENCE_TYPES.map((type) => [type, ['name', 'url', 'address']])),
}

/** Keys whose value must be an absolute URL on the site (or an allowed image host). */
const URL_KEYS = new Set(['url', 'item', 'logo', 'image', '@id'])
/** Keys whose value is a schema.org or GoodRelations identifier, not a page of the site. */
const IDENTIFIER_KEYS = new Set(['@context', 'availability', 'businessFunction'])
const FORBIDDEN_KEYS = ['email', 'telephone', 'contactPoint']
const EMAIL = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/

function typesOf(node) {
  const type = node?.['@type']
  return Array.isArray(type) ? type : type === undefined ? [] : [type]
}

function isEmptyValue(value) {
  if (value === null || value === undefined || value === '') return true
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value).length === 0 || (Object.keys(value).length === 1 && '@type' in value)
  return false
}

/** Every [path, key, value] under a node, depth first. */
function* walk(value, path = '$') {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield [`${path}[${index}]`, null, item]
      yield* walk(item, `${path}[${index}]`)
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      yield [`${path}.${key}`, key, item]
      yield* walk(item, `${path}.${key}`)
    }
  }
}

function originOf(url) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * @param {(string | object)[]} blocks raw JSON-LD script texts or parsed values
 * @param {{
 *   siteUrl: string,
 *   imageOrigins?: string[],
 *   requireTypes?: string[],
 *   forbidTypes?: string[],
 * }} options `requireTypes` / `forbidTypes` name types that must / must not appear anywhere on the page.
 */
export function checkJsonLd(blocks, options) {
  const results = []
  const add = (code, ok, label, detail = '') => results.push({ code, ok: Boolean(ok), label, detail: ok ? '' : detail })
  const siteOrigin = originOf(options.siteUrl)
  const imageOrigins = new Set([siteOrigin, ...(options.imageOrigins ?? []).map(originOf)])
  const seenTypes = new Set()

  const parsed = []
  blocks.forEach((raw, index) => {
    if (typeof raw !== 'string') return parsed.push({ index, node: raw })
    try {
      parsed.push({ index, node: JSON.parse(raw) })
    } catch (error) {
      add('parse', false, `block ${index + 1} is valid JSON`, String(error.message))
    }
  })
  if (parsed.length) add('parse', true, `all ${blocks.length} blocks are valid JSON`)
  add('present', blocks.length > 0, 'the page has at least one JSON-LD block', 'no JSON-LD found')

  // A block may be one node or an array of nodes.
  const nodes = parsed.flatMap(({ index, node }) => (Array.isArray(node) ? node : [node]).map((item) => ({ index, node: item })))

  for (const { index, node } of nodes) {
    const name = `block ${index + 1} (${typesOf(node).join(', ') || 'no @type'})`
    add('context', node?.['@context'] === SCHEMA_CONTEXT, `${name}: @context is ${SCHEMA_CONTEXT}`, `got ${JSON.stringify(node?.['@context'])}`)

    const top = typesOf(node)
    const disallowed = top.filter((type) => !TOP_LEVEL_TYPES.includes(type))
    add('type-allowed', top.length > 0 && disallowed.length === 0, `${name}: @type is allowed`, top.length ? `not allowed: ${disallowed.join(', ')}` : 'no @type')
    top.forEach((type) => seenTypes.add(type))

    // Required properties, for the node and every typed node below it.
    const missing = []
    const checkRequired = (value, path) => {
      for (const type of typesOf(value)) {
        for (const property of REQUIRED[type] ?? []) {
          if (isEmptyValue(value[property])) missing.push(`${type}.${property} at ${path}`)
        }
      }
    }
    checkRequired(node, '$')
    const nested = []
    for (const [path, key, value] of walk(node)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        checkRequired(value, path)
        for (const type of typesOf(value)) {
          seenTypes.add(type)
          if (!NESTED_TYPES.includes(type) && !TOP_LEVEL_TYPES.includes(type)) nested.push(`${type} at ${path}`)
        }
      }
    }
    add('required-properties', missing.length === 0, `${name}: required properties present`, `missing ${missing.join('; ')}`)
    add('nested-type-allowed', nested.length === 0, `${name}: nested types are allowed`, nested.join('; '))

    // Breadcrumb and list positions
    const lists = [node, ...[...walk(node)].map(([, , value]) => value)].filter((value) => value && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.itemListElement))
    const badPositions = lists.filter((list) => list.itemListElement.some((item, position) => item?.position !== position + 1)).length
    add('list-positions', badPositions === 0, `${name}: list items are numbered 1, 2, 3 …`, `${badPositions} list(s) with wrong positions`)
    for (const list of lists) {
      if (typesOf(list).includes('ItemList') && list.numberOfItems !== list.itemListElement.length) {
        add('item-list-count', false, `${name}: numberOfItems equals the number of items`, `${list.numberOfItems} vs ${list.itemListElement.length}`)
      }
      if (typesOf(list).includes('BreadcrumbList')) {
        const bad = list.itemListElement.filter((item) => typeof item?.item !== 'string')
        add('breadcrumb-item', bad.length === 0, `${name}: every breadcrumb has an item URL`, `${bad.length} without`)
      }
    }

    // URLs
    const badUrls = []
    for (const [path, key, value] of walk(node)) {
      if (typeof value === 'string' && key !== null && !IDENTIFIER_KEYS.has(key)) {
        if (URL_KEYS.has(key)) {
          const origin = originOf(value)
          const allowed = key === 'image' ? imageOrigins : new Set([siteOrigin])
          if (!ABSOLUTE_URL.test(value)) badUrls.push(`${path} is not absolute: "${value}"`)
          else if (!allowed.has(origin)) badUrls.push(`${path} is on ${origin}, not on the site`)
        } else if (/^\.{0,2}\/[^\s]/.test(value) && !/\s/.test(value) && key !== 'unitCode') {
          badUrls.push(`${path} looks like a relative URL: "${value}"`)
        }
      }
      if (typeof value === 'string' && key === null) {
        // an entry of a URL-valued array such as image: [ … ]
        const parentKey = path.replace(/\[\d+\]$/, '').split('.').pop()
        if (URL_KEYS.has(parentKey)) {
          const origin = originOf(value)
          const allowed = parentKey === 'image' ? imageOrigins : new Set([siteOrigin])
          if (!ABSOLUTE_URL.test(value)) badUrls.push(`${path} is not absolute: "${value}"`)
          else if (!allowed.has(origin)) badUrls.push(`${path} is on ${origin}, not on the site`)
        }
      }
    }
    add('absolute-urls', badUrls.length === 0, `${name}: every URL is absolute and on the site`, badUrls.join('; '))

    // Emptiness
    const empties = []
    for (const [path, , value] of walk(node)) if (isEmptyValue(value)) empties.push(path)
    add('no-empty-values', empties.length === 0, `${name}: no empty string, null, empty array or empty object`, empties.join(', '))

    // Contact details
    const contact = []
    for (const [path, key, value] of walk(node)) {
      if (key !== null && FORBIDDEN_KEYS.includes(key)) contact.push(path)
      if (typeof value === 'string' && EMAIL.test(value)) contact.push(`${path} holds an email address`)
    }
    add('no-contact-details', contact.length === 0, `${name}: no email, telephone or contactPoint`, contact.join(', '))
  }

  for (const type of options.requireTypes ?? []) {
    add(`has-type:${type}`, seenTypes.has(type), `the page has a ${type}`, `types seen: ${[...seenTypes].join(', ') || 'none'}`)
  }
  for (const type of options.forbidTypes ?? []) {
    add(`no-type:${type}`, !seenTypes.has(type), `the page has no ${type}`, `${type} is present`)
  }
  return results
}

const ABSOLUTE_URL = /^https?:\/\/[^\s/]+/i
