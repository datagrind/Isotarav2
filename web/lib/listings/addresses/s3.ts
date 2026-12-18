// The small subset of the S3 interface the address files use (docs/listings/ADDRESS_FILES.md
// section 3), with AWS Signature Version 4 signing. Only `node:crypto` and the global `fetch`, so it
// runs inside the Next.js server and in a plain `node script.ts`. A secret is never logged and never
// put in an error message.

import { createHash, createHmac } from 'node:crypto'

export interface S3Config {
  /** 'http://127.0.0.1:8791' or 'https://<account>.r2.cloudflarestorage.com', no trailing slash. */
  endpoint: string
  bucket: string
  /** 'auto' for R2. */
  region: string
  accessKeyId?: string
  secretAccessKey?: string
}

export const DEFAULT_ADDRESS_BUCKET = 'isotara-addresses'

function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name]?.trim()
  return value ? value : undefined
}

/**
 * From R2_ENDPOINT / R2_ACCOUNT_ID / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY
 * (ADDRESS_FILES.md section 2). `null` when neither R2_ENDPOINT nor R2_ACCOUNT_ID is set.
 * Throws when only one of the two keys is set.
 */
export function s3ConfigFromEnv(env: Record<string, string | undefined> = process.env): S3Config | null {
  const explicit = envValue(env, 'R2_ENDPOINT')
  const account = envValue(env, 'R2_ACCOUNT_ID')
  if (!explicit && !account) return null
  const endpoint = (explicit ?? `https://${account}.r2.cloudflarestorage.com`).replace(/\/+$/, '')
  const accessKeyId = envValue(env, 'R2_ACCESS_KEY_ID')
  const secretAccessKey = envValue(env, 'R2_SECRET_ACCESS_KEY')
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error('Set both R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, or neither.')
  }
  const config: S3Config = { endpoint, bucket: envValue(env, 'R2_BUCKET') ?? DEFAULT_ADDRESS_BUCKET, region: 'auto' }
  if (accessKeyId && secretAccessKey) {
    config.accessKeyId = accessKeyId
    config.secretAccessKey = secretAccessKey
  }
  return config
}

// --- Signature Version 4 ---------------------------------------------------------------------

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key: string | Uint8Array, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest()
}

/** Everything except A-Z a-z 0-9 - . _ ~ is percent-encoded (upper-case hex). */
function encodeSigV4(text: string): string {
  return encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** A key, segment by segment: `/` stays a separator. */
function encodeKey(key: string): string {
  return key.split('/').map(encodeSigV4).join('/')
}

function canonicalPath(url: URL): string {
  return url.pathname
    .split('/')
    .map((segment) => encodeSigV4(decodeURIComponent(segment)))
    .join('/')
}

function canonicalQuery(url: URL): string {
  const pairs: [string, string][] = []
  for (const [name, value] of url.searchParams) pairs.push([encodeSigV4(name), encodeSigV4(value)])
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  return pairs.map(([name, value]) => `${name}=${value}`).join('&')
}

export interface SignInput {
  method: string
  url: URL
  /** Headers to send and sign (any case); host is added from the URL. */
  headers: Record<string, string>
  /** Hex SHA-256 of the body (of the empty string for GET, HEAD, DELETE). */
  payloadHash: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  /** Default 's3'. */
  service?: string
  now: Date
}

function amzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/**
 * Returns every header to send: the input headers plus x-amz-date, x-amz-content-sha256 and
 * authorization. Every header sent is signed (host is signed but not returned: the HTTP client sets
 * it). An x-amz-date already in the input is kept, so a server can re-check a request it received.
 */
export function signedHeaders(input: SignInput): Record<string, string> {
  const service = input.service ?? 's3'
  const payloadHash = input.payloadHash || EMPTY_SHA256
  const out: Record<string, string> = {}
  const signed = new Map<string, string>()
  for (const [name, value] of Object.entries(input.headers)) {
    const lower = name.toLowerCase()
    if (lower === 'authorization' || lower === 'host' || lower === 'x-amz-content-sha256') continue
    out[name] = value
    signed.set(lower, value.trim().replace(/\s+/g, ' '))
  }
  let date = signed.get('x-amz-date')
  if (date === undefined) {
    date = amzDate(input.now)
    out['x-amz-date'] = date
    signed.set('x-amz-date', date)
  }
  out['x-amz-content-sha256'] = payloadHash
  signed.set('x-amz-content-sha256', payloadHash)
  signed.set('host', input.url.host)

  const names = [...signed.keys()].sort()
  const canonicalHeaders = names.map((name) => `${name}:${signed.get(name)}\n`).join('')
  const signedList = names.join(';')
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPath(input.url),
    canonicalQuery(input.url),
    canonicalHeaders,
    signedList,
    payloadHash,
  ].join('\n')

  const day = date.slice(0, 8)
  const scope = `${day}/${input.region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', date, scope, sha256Hex(canonicalRequest)].join('\n')
  const kDate = hmac(`AWS4${input.secretAccessKey}`, day)
  const kRegion = hmac(kDate, input.region)
  const kService = hmac(kRegion, service)
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex')
  out.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedList}, Signature=${signature}`
  return out
}

// --- Client ----------------------------------------------------------------------------------

export class S3Error extends Error {
  status: number
  code: string | null
  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = 'S3Error'
    this.status = status
    this.code = code
  }
}

export interface S3Object {
  bytes: Uint8Array
  /** Size of the whole object. */
  size: number | null
  etag: string | null
}

export interface S3Client {
  /** null when the key does not exist. range.end is exclusive (like Array.slice); suffix = the last n bytes. */
  get(
    key: string,
    opts?: { range?: { start: number; end: number } | { suffix: number }; signal?: AbortSignal },
  ): Promise<S3Object | null>
  head(key: string): Promise<{ size: number; etag: string | null } | null>
  put(key: string, body: Uint8Array | string, opts?: { contentType?: string }): Promise<void>
  delete(key: string): Promise<void>
  /** Follows continuation tokens to the end. */
  list(
    prefix: string,
    opts?: { delimiter?: string },
  ): Promise<{ objects: { key: string; size: number }[]; prefixes: string[] }>
  /** Requests sent and response body bytes received since creation or the last reset. */
  stats(): { requests: number; bytes: number }
  resetStats(): void
}

export interface S3ClientOptions {
  fetch?: typeof fetch
  now?: () => Date
  /** Per request, default 10 000. */
  timeoutMs?: number
  /** Extra attempts for get, head and list on a network error or a 5xx answer; default 1. */
  retries?: number
  /** max-keys sent with each list request (the server's default when unset). Used to test paging. */
  listPageSize?: number
}

const RETRY_PAUSE_MS = 100

function xmlText(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)
  return match ? xmlDecode(match[1]) : null
}

function xmlDecode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|quot|apos|amp);/g, (_all, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
      return String.fromCodePoint(code)
    }
    return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[entity] as string
  })
}

interface RawResponse {
  status: number
  headers: Headers
  bytes: Uint8Array
}

export function createS3Client(config: S3Config, opts: S3ClientOptions = {}): S3Client {
  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? (() => new Date())
  const timeoutMs = opts.timeoutMs ?? 10_000
  const retries = opts.retries ?? 1
  const endpoint = config.endpoint.replace(/\/+$/, '')
  const stats = { requests: 0, bytes: 0 }
  const decoder = new TextDecoder()

  function urlFor(key: string | null, query: [string, string][] = []): URL {
    let text = `${endpoint}/${encodeSigV4(config.bucket)}`
    if (key !== null) text += `/${encodeKey(key)}`
    if (query.length > 0) text += `?${query.map(([name, value]) => `${encodeSigV4(name)}=${encodeSigV4(value)}`).join('&')}`
    return new URL(text)
  }

  async function send(
    method: string,
    url: URL,
    headers: Record<string, string>,
    body: Uint8Array | null,
    maxAttempts: number,
    signal?: AbortSignal,
  ): Promise<RawResponse> {
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= maxAttempts
      let outgoing = headers
      if (config.accessKeyId && config.secretAccessKey) {
        outgoing = signedHeaders({
          method,
          url,
          headers,
          payloadHash: body ? sha256Hex(body) : EMPTY_SHA256,
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
          region: config.region,
          now: now(),
        })
      }
      const timeout = AbortSignal.timeout(timeoutMs)
      stats.requests++
      try {
        const response = await doFetch(url, {
          method,
          headers: outgoing,
          body: (body ?? undefined) as BodyInit | undefined,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        const bytes = new Uint8Array(await response.arrayBuffer())
        stats.bytes += bytes.length
        if (response.status >= 500 && !last) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS))
          continue
        }
        return { status: response.status, headers: response.headers, bytes }
      } catch (error) {
        if (last || signal?.aborted) throw error
        await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS))
      }
    }
  }

  function fail(method: string, what: string, response: RawResponse): never {
    const code = xmlText(decoder.decode(response.bytes), 'Code')
    throw new S3Error(`S3 ${method} ${what} failed: ${response.status}${code ? ` ${code}` : ''}`, response.status, code)
  }

  function totalFromContentRange(value: string | null): number | null {
    const match = value ? /\/(\d+)\s*$/.exec(value) : null
    return match ? Number(match[1]) : null
  }

  return {
    async get(key, getOpts = {}) {
      const headers: Record<string, string> = {}
      const range = getOpts.range
      if (range) {
        headers.range =
          'suffix' in range ? `bytes=-${range.suffix}` : `bytes=${range.start}-${range.end - 1}`
      }
      const response = await send('GET', urlFor(key), headers, null, 1 + retries, getOpts.signal)
      if (response.status === 404) return null
      if (response.status !== 200 && response.status !== 206) fail('GET', key, response)
      const size =
        response.status === 206
          ? totalFromContentRange(response.headers.get('content-range'))
          : response.bytes.length
      return { bytes: response.bytes, size, etag: response.headers.get('etag') }
    },

    async head(key) {
      const response = await send('HEAD', urlFor(key), {}, null, 1 + retries)
      if (response.status === 404) return null
      if (response.status !== 200) fail('HEAD', key, response)
      const length = response.headers.get('content-length')
      if (length === null) throw new S3Error(`S3 HEAD ${key}: the answer has no Content-Length`, 200, null)
      return { size: Number(length), etag: response.headers.get('etag') }
    },

    async put(key, body, putOpts = {}) {
      const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
      const response = await send(
        'PUT',
        urlFor(key),
        { 'content-type': putOpts.contentType ?? 'application/octet-stream' },
        bytes,
        1,
      )
      if (response.status < 200 || response.status > 299) fail('PUT', key, response)
    },

    async delete(key) {
      const response = await send('DELETE', urlFor(key), {}, null, 1)
      if (response.status < 200 || response.status > 299) fail('DELETE', key, response)
    },

    async list(prefix, listOpts = {}) {
      const objects: { key: string; size: number }[] = []
      const prefixes: string[] = []
      let token: string | null = null
      do {
        const query: [string, string][] = [['list-type', '2']]
        if (prefix) query.push(['prefix', prefix])
        if (listOpts.delimiter) query.push(['delimiter', listOpts.delimiter])
        if (opts.listPageSize) query.push(['max-keys', String(opts.listPageSize)])
        if (token) query.push(['continuation-token', token])
        const response = await send('GET', urlFor(null, query), {}, null, 1 + retries)
        if (response.status !== 200) fail('LIST', prefix, response)
        const xml = decoder.decode(response.bytes)
        for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = xmlText(match[1], 'Key')
          if (key !== null) objects.push({ key, size: Number(xmlText(match[1], 'Size') ?? 0) })
        }
        for (const match of xml.matchAll(/<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g)) {
          const found = xmlText(match[1], 'Prefix')
          if (found !== null) prefixes.push(found)
        }
        token = xmlText(xml, 'IsTruncated') === 'true' ? xmlText(xml, 'NextContinuationToken') : null
      } while (token)
      return { objects, prefixes }
    },

    stats: () => ({ ...stats }),
    resetStats() {
      stats.requests = 0
      stats.bytes = 0
    },
  }
}
