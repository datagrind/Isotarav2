// Uploads one built release (addresses/v={release}/ of a bucket-root folder) to the address bucket
// (docs/listings/ADDRESS_FILES.md sections 1 to 3). upload.ts and refresh.ts call uploadRelease().
// Nothing here prints an object key, an access key or a secret.

import { readdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { S3Error, createS3Client, s3ConfigFromEnv } from '../../lib/listings/addresses/s3.ts'
import type { S3Client } from '../../lib/listings/addresses/s3.ts'
import { DEFAULT_OUT, compareReleases, formatBytes, isReleaseName, jsonText, withAddressesRelease } from './common.ts'

export const UPLOAD_USAGE = 'Usage: node scripts/addresses/upload.ts [--from DIR] [--release R] [--concurrency 8] [--dry-run] [--set-current]'

export interface UploadOptions {
  from: string
  /** null: the newest release in the folder. */
  release: string | null
  concurrency: number
  dryRun: boolean
  setCurrent: boolean
}

export function parseUploadArgs(argv: string[]): UploadOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      from: { type: 'string' },
      release: { type: 'string' },
      concurrency: { type: 'string', default: '8' },
      'dry-run': { type: 'boolean', default: false },
      'set-current': { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.release !== undefined && !isReleaseName(values.release)) {
    throw new Error(`--release must be a release name such as 2026-12-16.0, got "${values.release}".`)
  }
  const concurrency = Number(values.concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) {
    throw new Error(`--concurrency must be an integer from 1 to 64, got "${values.concurrency}".`)
  }
  return {
    from: values.from ?? DEFAULT_OUT,
    release: values.release ?? null,
    concurrency,
    dryRun: values['dry-run'] as boolean,
    setCurrent: values['set-current'] as boolean,
  }
}

/** Release folders found in `addresses/` of a bucket-root folder, oldest first. */
export function localReleases(from: string): string[] {
  try {
    return readdirSync(join(from, 'addresses'))
      .filter((name) => name.startsWith('v=') && isReleaseName(name.slice(2)))
      .map((name) => name.slice(2))
      .sort(compareReleases)
  } catch {
    return []
  }
}

export function contentTypeOf(path: string): string {
  return path.endsWith('.json') ? 'application/json' : 'application/octet-stream'
}

/** Keys (relative to the bucket root) of every file of a release folder, `index.json` last. */
export function releaseFiles(from: string, release: string): { key: string; path: string; size: number }[] {
  const root = join(from, 'addresses', `v=${release}`)
  const found: { key: string; path: string; size: number }[] = []
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`)
      else found.push({ key: `addresses/v=${release}/${prefix}${entry.name}`, path: join(dir, entry.name), size: statSync(join(dir, entry.name)).size })
    }
  }
  walk(root, '')
  const index = `addresses/v=${release}/index.json`
  return [...found.filter((f) => f.key !== index).sort((a, b) => (a.key < b.key ? -1 : 1)), ...found.filter((f) => f.key === index)]
}

/** The client of the R2_* environment, or throws when the store is off. */
export function clientFromEnv(env: Record<string, string | undefined> = process.env): S3Client {
  const config = s3ConfigFromEnv(env)
  if (!config) throw new Error('The address store is off: set R2_ENDPOINT (or R2_ACCOUNT_ID) and the R2_* variables first.')
  return createS3Client(config, { timeoutMs: 120_000 })
}

/** A request that failed, without the object key that S3Error puts in its message. */
function plain(error: unknown): Error {
  if (error instanceof S3Error) return new Error(`the store answered ${error.status}${error.code ? ` ${error.code}` : ''}`)
  return new Error(error instanceof Error ? error.message : String(error))
}

async function putWithRetries(client: S3Client, key: string, body: Uint8Array, contentType: string): Promise<void> {
  let last: unknown
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await client.put(key, body, { contentType })
      return
    } catch (error) {
      last = error
      await new Promise((done) => setTimeout(done, 200 * attempt))
    }
  }
  throw plain(last)
}

export async function readCurrent(client: S3Client): Promise<Record<string, unknown> | null> {
  const object = await client.get('current.json')
  if (!object) return null
  return JSON.parse(new TextDecoder().decode(object.bytes)) as Record<string, unknown>
}

/** Overwrites `current.json` with `addresses` = the release; its other fields are kept. */
export async function setCurrentRelease(client: S3Client, release: string): Promise<void> {
  const next = withAddressesRelease(await readCurrent(client), release)
  await client.put('current.json', jsonText(next), { contentType: 'application/json' })
}

export interface UploadSummary {
  release: string
  uploaded: number
  skipped: number
  bytes: number
  /** Files that were not in the bucket with the same size, and their bytes (also in a dry run). */
  planned: number
  plannedBytes: number
  seconds: number
  pointerSet: boolean
}

export async function uploadRelease(
  client: S3Client,
  options: UploadOptions,
  log: (line: string) => void = console.log,
): Promise<UploadSummary> {
  const started = Date.now()
  const release = options.release ?? localReleases(options.from).at(-1)
  if (!release) throw new Error(`No release found in ${options.from}/addresses/.`)
  const files = releaseFiles(options.from, release)
  if (files.length === 0 || !files.some((f) => f.key.endsWith('/index.json'))) {
    throw new Error(`Release ${release} in ${options.from} has no index.json: the build did not finish.`)
  }
  const listed = await client.list(`addresses/v=${release}/`)
  const there = new Map(listed.objects.map((o) => [o.key, o.size]))
  const todo = files.filter((f) => there.get(f.key) !== f.size)
  const skipped = files.length - todo.length
  const todoBytes = todo.reduce((sum, f) => sum + f.size, 0)
  log(`release ${release}: ${files.length} files, ${skipped} already in the bucket, ${todo.length} to upload (${formatBytes(todoBytes)})`)

  let uploaded = 0
  let bytes = 0
  if (!options.dryRun) {
    const upload = async (file: { key: string; path: string; size: number }) => {
      const body = await readFile(file.path)
      await putWithRetries(client, file.key, body, contentTypeOf(file.key))
      uploaded += 1
      bytes += file.size
      if (uploaded % 500 === 0) log(`  ${uploaded}/${todo.length} uploaded`)
    }
    const indexFile = todo.filter((f) => f.key.endsWith('/index.json'))
    const rest = todo.filter((f) => !f.key.endsWith('/index.json'))
    let next = 0
    const worker = async () => {
      while (next < rest.length) {
        const file = rest[next]
        next += 1
        await upload(file)
      }
    }
    await Promise.all(Array.from({ length: Math.min(options.concurrency, rest.length) }, worker))
    for (const file of indexFile) await upload(file)
  }
  let pointerSet = false
  if (options.setCurrent) {
    if (options.dryRun) log(`dry run: would set current.json to ${release}`)
    else {
      await setCurrentRelease(client, release)
      pointerSet = true
    }
  }
  const seconds = (Date.now() - started) / 1000
  if (options.dryRun) log(`dry run: would upload ${todo.length}, skip ${skipped}, ${formatBytes(todoBytes)}`)
  else log(`uploaded ${uploaded}, skipped ${skipped}, ${formatBytes(bytes)} (${bytes} bytes), ${seconds.toFixed(1)}s${pointerSet ? ', current.json set' : ''}`)
  return { release, uploaded, skipped, bytes, planned: todo.length, plannedBytes: todoBytes, seconds, pointerSet }
}
