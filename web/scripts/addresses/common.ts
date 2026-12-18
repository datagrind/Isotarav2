// Pieces shared by the address build, upload and refresh scripts (docs/listings/ADDRESS_FILES.md).

import { mkdirSync, writeFileSync } from 'node:fs'
import * as http from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WEB_ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const DEFAULT_WORK = fileURLToPath(new URL('../../.data/addresses/work', import.meta.url))
export const DEFAULT_OUT = fileURLToPath(new URL('../../.data/addresses/bucket', import.meta.url))
export const ROW_GROUP_SIZE = 6144

/** Lets the global fetch use HTTPS_PROXY when the environment sets one (Node 24 has the call; older ones ignore it). */
export function useEnvProxy(): void {
  const setProxy = (http as unknown as { setGlobalProxyFromEnv?: () => void }).setGlobalProxyFromEnv
  if (setProxy && (process.env.HTTPS_PROXY || process.env.https_proxy)) setProxy()
}

/** True when the module is the script that node was started with. */
export function isEntryPoint(metaUrl: string): boolean {
  return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(metaUrl)
}

/** Compact JSON with every object's keys in sorted order (not relying on JS key order). */
export function stringifySorted(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((item) => stringifySorted(item)).join(',')}]`
  const entries: [string, unknown][] = value instanceof Map ? [...value.entries()] : Object.entries(value)
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stringifySorted(item)}`).join(',')}}`
}

/** The text of a JSON file of the bucket: UTF-8, compact, sorted keys, a newline at the end. */
export function jsonText(value: unknown): string {
  return `${stringifySorted(value)}\n`
}

export function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, jsonText(value), 'utf8')
}

// --- Overture releases ---------------------------------------------------------------------

export const OVERTURE_BASE = 'https://overturemaps-us-west-2.s3.amazonaws.com'
const RELEASE_NAME = /^(\d{4}-\d{2}-\d{2})\.(\d+)$/

export function isReleaseName(name: string): boolean {
  return RELEASE_NAME.test(name)
}

/** Negative when a is older than b; releases are `YYYY-MM-DD.N`, N compared as a number. */
export function compareReleases(a: string, b: string): number {
  const left = RELEASE_NAME.exec(a)
  const right = RELEASE_NAME.exec(b)
  if (!left || !right) throw new Error(`Not a release name: ${left ? b : a}`)
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1
  return Number(left[2]) - Number(right[2])
}

/** The newest of several release names; names that are not releases are ignored. null when none. */
export function newestRelease(names: readonly string[]): string | null {
  const releases = names.filter(isReleaseName).sort(compareReleases)
  return releases.length > 0 ? releases[releases.length - 1] : null
}

function xmlDecode(text: string): string {
  return text.replace(/&(lt|gt|quot|apos|amp);/g, (_all, entity: string) => {
    return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[entity] as string
  })
}

async function listOverture(query: Record<string, string>): Promise<{ keys: string[]; prefixes: string[] }> {
  const keys: string[] = []
  const prefixes: string[] = []
  let token: string | null = null
  do {
    const params = new URLSearchParams({ 'list-type': '2', ...query })
    if (token) params.set('continuation-token', token)
    const response = await fetch(`${OVERTURE_BASE}/?${params}`, { signal: AbortSignal.timeout(60_000) })
    if (!response.ok) throw new Error(`Listing Overture failed: HTTP ${response.status}`)
    const xml = await response.text()
    for (const match of xml.matchAll(/<Contents>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Contents>/g)) keys.push(xmlDecode(match[1]))
    for (const match of xml.matchAll(/<CommonPrefixes>\s*<Prefix>([\s\S]*?)<\/Prefix>/g)) prefixes.push(xmlDecode(match[1]))
    const next = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) && next ? xmlDecode(next[1]) : null
  } while (token)
  return { keys, prefixes }
}

/** Release names found under `release/` of Overture's public bucket. */
export async function listOvertureReleases(): Promise<string[]> {
  const { prefixes } = await listOverture({ prefix: 'release/', delimiter: '/' })
  return prefixes.map((prefix) => prefix.replace(/^release\//, '').replace(/\/$/, ''))
}

/** The newest Overture release, or throws. */
export async function latestOvertureRelease(): Promise<string> {
  const newest = newestRelease(await listOvertureReleases())
  if (!newest) throw new Error('No Overture release found.')
  return newest
}

/** HTTPS URLs of the address files of a release. */
export async function listAddressFiles(release: string): Promise<string[]> {
  const { keys } = await listOverture({ prefix: `release/${release}/theme=addresses/type=address/` })
  return keys.filter((key) => !key.endsWith('/')).map((key) => `${OVERTURE_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`)
}

// --- The pointer and the index of a release -------------------------------------------------

export interface CurrentPointer {
  acs: string | null
  addresses: string | null
  buildings: string | null
  places: string | null
  [other: string]: unknown
}

/** `current.json` with `addresses` set to the release; the other fields are kept. */
export function withAddressesRelease(existing: Record<string, unknown> | null, release: string): CurrentPointer {
  return { acs: null, buildings: null, places: null, ...(existing ?? {}), addresses: release }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`
}

export function fail(message: string, usage?: string): never {
  console.error(message)
  if (usage) console.error(usage)
  process.exit(1)
}
