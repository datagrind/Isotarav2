// The address store: configuration, the storage client, the release pointer, manifests, the ZIP
// reference files and the time limit of a lookup. Everything is cached in memory for the life of
// the process (docs/listings/ADDRESS_FILES.md sections 6 and 7). Plain TypeScript with no Next.js
// import and no work at import time, so a plain `node script.ts` can use it.

import { createS3Client, s3ConfigFromEnv, S3Error } from './s3.ts'
import type { S3Client, S3Config } from './s3.ts'

/** The store is configured but could not be read. The message never holds a secret or a URL. */
export class AddressStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddressStoreError'
  }
}

export interface Manifest {
  v: number
  state: string
  release: string
  addresses: number
  counties: Record<string, string>
  cities: Record<string, [string, [string, number][]]>
  zips: Record<string, [string[], string]>
}

/** `[state, county code, county name, [[city slug, city name], …]]` */
export type ZipEntry = [string, string, string, [string, string][]]

/** The parts of `index.json` the site reads (ADDRESS_FILES.md section 6). */
export interface AddressIndexFile {
  release?: unknown
  built_at?: unknown
  totals?: { addresses?: unknown }
  sources?: Record<string, unknown>
}

export const POINTER_TTL_MS = 10 * 60 * 1000
/** After a failed re-read of current.json the last good value is kept this long before the next try. */
export const POINTER_RETRY_MS = 30 * 1000
export const LOOKUP_TIMEOUT_MS = 5000

interface Runtime {
  config: S3Config | null
  configError: boolean
  client: S3Client | null
}

let runtime: Runtime | null = null
let carried = { requests: 0, bytes: 0 }
let clock: () => number = Date.now

interface Pointer {
  release: string | null
  /** The ACS year named by current.json (`acs`), or null. */
  acs: string | null
  until: number
}
let pointer: Pointer | null = null
let pointerLoad: Promise<Pointer> | null = null

const manifests = new Map<string, Promise<Manifest | null>>()
const zipFiles = new Map<string, Promise<Record<string, ZipEntry> | null>>()
const indexes = new Map<string, Promise<AddressIndexFile | null>>()

function open(): Runtime {
  if (runtime) return runtime
  let config: S3Config | null = null
  let configError = false
  try {
    config = s3ConfigFromEnv()
  } catch {
    configError = true
  }
  runtime = { config, configError, client: config ? createS3Client(config) : null }
  return runtime
}

/** True when R2_ENDPOINT or R2_ACCOUNT_ID is set (a half-set key pair counts: lookups then throw). */
export function addressStoreConfigured(): boolean {
  const state = open()
  return state.config !== null || state.configError
}

/** The client, or null when the store is off. Throws AddressStoreError for a broken configuration. */
export function storeClient(): S3Client | null {
  const state = open()
  if (state.configError) throw new AddressStoreError('The address store is configured wrongly (check the R2_* variables).')
  return state.client
}

export function addressStoreStats(): { requests: number; bytes: number } {
  const own = runtime?.client?.stats() ?? { requests: 0, bytes: 0 }
  return { requests: carried.requests + own.requests, bytes: carried.bytes + own.bytes }
}

export function resetAddressStoreStats(): void {
  carried = { requests: 0, bytes: 0 }
  runtime?.client?.resetStats()
}

/** Forgets the configuration and every cached value; the statistics keep counting. */
export function resetStoreCaches(): void {
  const own = runtime?.client?.stats()
  if (own) carried = { requests: carried.requests + own.requests, bytes: carried.bytes + own.bytes }
  runtime = null
  pointer = null
  pointerLoad = null
  manifests.clear()
  zipFiles.clear()
  indexes.clear()
  clock = Date.now
}

/** For tests: replaces the clock the pointer cache uses. `resetAddressStore()` puts the real one back. */
export function setStoreClock(now: () => number): void {
  clock = now
}

/** Turns anything a read can throw into an AddressStoreError with a message that is safe to show. */
export function toStoreError(error: unknown): AddressStoreError {
  if (error instanceof AddressStoreError) return error
  if (error instanceof S3Error) return new AddressStoreError(`The address store answered with an error (HTTP ${error.status}).`)
  const name = error instanceof Error ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError') return new AddressStoreError('The address store did not answer in time.')
  if (error instanceof TypeError) return new AddressStoreError('The address store could not be reached.')
  return new AddressStoreError('The address files could not be read.')
}

/**
 * Runs `work` with a time limit. Any failure becomes an AddressStoreError. `work` gets a signal that
 * is aborted at the limit so that requests only this lookup waits for stop too.
 */
export async function withLimit<T>(work: (signal: AbortSignal) => Promise<T>, ms: number = LOOKUP_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new AddressStoreError('The address store did not answer in time.'))
    }, ms)
  })
  const running = work(controller.signal)
  running.catch(() => {})
  try {
    return await Promise.race([running, expired])
  } catch (error) {
    throw toStoreError(error)
  } finally {
    clearTimeout(timer)
  }
}

async function readJson<T>(client: S3Client, key: string): Promise<T | null> {
  const object = await client.get(key)
  if (object === null) return null
  return JSON.parse(new TextDecoder().decode(object.bytes)) as T
}

/** Shares one request among callers; a failed load is not cached. */
function cached<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const found = map.get(key)
  if (found) return found
  const promise = load()
  map.set(key, promise)
  promise.catch(() => {
    if (map.get(key) === promise) map.delete(key)
  })
  return promise
}

/**
 * The release named by current.json (`addresses`), or null when there is none. Cached for 10
 * minutes; while a re-read fails the last good value stays in use. Null when the store is off.
 */
export async function currentRelease(): Promise<string | null> {
  return (await currentPointer())?.release ?? null
}

/** The fields of current.json the site uses, cached like `currentRelease`. Null when the store is off. */
export async function currentPointer(): Promise<{ release: string | null; acs: string | null } | null> {
  const client = storeClient()
  if (!client) return null
  const at = clock()
  if (pointer && pointer.until > at) return pointer
  if (!pointerLoad) {
    const previous = pointer
    const load = (async (): Promise<Pointer> => {
      try {
        const file = await readJson<{ addresses?: unknown; acs?: unknown }>(client, 'current.json')
        const release = file && typeof file.addresses === 'string' && file.addresses ? file.addresses : null
        const acs = file && typeof file.acs === 'string' && file.acs ? file.acs : null
        return { release, acs, until: clock() + POINTER_TTL_MS }
      } catch (error) {
        if (previous) return { release: previous.release, acs: previous.acs, until: clock() + POINTER_RETRY_MS }
        throw toStoreError(error)
      }
    })()
    pointerLoad = load
    const settle = (): void => {
      if (pointerLoad === load) pointerLoad = null
    }
    load.then(
      (value) => {
        if (pointerLoad === load) {
          if (pointer && pointer.release !== value.release) {
            manifests.clear()
            zipFiles.clear()
            indexes.clear()
          }
          pointer = value
        }
        settle()
      },
      settle,
    )
  }
  return await pointerLoad
}

export function releasePrefix(release: string): string {
  return `addresses/v=${release}`
}

/** The manifest of a state, or null when the state has no files (no manifest). */
export async function loadManifest(release: string, state: string): Promise<Manifest | null> {
  const client = storeClient()
  if (!client) return null
  return cached(manifests, `${release}/${state}`, async () => {
    const manifest = await readJson<Manifest>(client, `${releasePrefix(release)}/state=${state}/manifest.json`)
    if (manifest && (typeof manifest.cities !== 'object' || manifest.cities === null || typeof manifest.counties !== 'object')) {
      throw new AddressStoreError('The address files could not be read.')
    }
    return manifest
  })
}

/** One `zip3=NNN.json` file: ZIP to entry; null when the file does not exist. */
export async function loadZipFile(release: string, zip3: string): Promise<Record<string, ZipEntry> | null> {
  const client = storeClient()
  if (!client) return null
  return cached(zipFiles, `${release}/${zip3}`, () =>
    readJson<Record<string, ZipEntry>>(client, `${releasePrefix(release)}/zips/zip3=${zip3}.json`),
  )
}

/** The `index.json` of a release, or null when the file does not exist. */
export async function loadIndexFile(release: string): Promise<AddressIndexFile | null> {
  const client = storeClient()
  if (!client) return null
  return cached(indexes, release, async () => {
    const file = await readJson<AddressIndexFile>(client, `${releasePrefix(release)}/index.json`)
    if (file !== null && (typeof file !== 'object' || Array.isArray(file))) throw new AddressStoreError('The address files could not be read.')
    return file
  })
}
