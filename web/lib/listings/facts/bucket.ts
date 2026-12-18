// What the fact providers read from the bucket: the `current.json` pointer and small JSON objects.
// Private to lib/listings/facts; written so it can later share a cache with the address reader.
import { createS3Client, s3ConfigFromEnv } from '../addresses/s3.ts'
import type { S3Client } from '../addresses/s3.ts'

const TTL_MS = 10 * 60 * 1000
const MAX_ENTRIES = 300

type Pointer = Record<string, unknown>
let pointer: { value: Pointer; at: number } | null = null
const objects = new Map<string, { value: unknown; at: number }>()

export function resetFactBucket(): void {
  pointer = null
  objects.clear()
}

function client(): S3Client | null {
  const config = s3ConfigFromEnv()
  return config ? createS3Client(config, { timeoutMs: 3000, retries: 0 }) : null
}

function parse(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(bytes))
}

/** `current.json`, cached 10 minutes; when a re-read fails the last good value is used. */
export async function currentPointer(): Promise<Pointer | null> {
  const s3 = client()
  if (!s3) return null
  if (pointer && Date.now() - pointer.at < TTL_MS) return pointer.value
  try {
    const object = await s3.get('current.json')
    const value = object ? parse(object.bytes) : null
    if (value && typeof value === 'object') pointer = { value: value as Pointer, at: Date.now() }
    else if (!pointer) return null
  } catch {
    if (!pointer) return null
  }
  return pointer ? pointer.value : null
}

/** A parsed JSON object. A missing object is cached as missing for 10 minutes. Errors are not cached. */
export async function readJson(key: string): Promise<unknown | null> {
  const s3 = client()
  if (!s3) return null
  const hit = objects.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const object = await s3.get(key)
  const value = object ? parse(object.bytes) : null
  objects.delete(key)
  objects.set(key, { value, at: Date.now() })
  while (objects.size > MAX_ENTRIES) objects.delete(objects.keys().next().value as string)
  return value
}
