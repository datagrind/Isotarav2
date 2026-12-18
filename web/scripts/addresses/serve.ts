// Local stand-in for the R2 bucket of the address files: the S3 subset of ADDRESS_FILES.md
// section 3 over a folder.
//
//   node scripts/addresses/serve.ts [--root DIR] [--port 8791] [--host 127.0.0.1] [--bucket isotara-addresses]
//                                   [--latency none|r2] [--access-key ID --secret-key SECRET] [--read-only] [--verbose]
//
// Also importable: `startStandIn({ root, port: 0 })` for tests and other scripts.

import { createHash, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DEFAULT_ADDRESS_BUCKET, signedHeaders } from '../../lib/listings/addresses/s3.ts'

export interface StandInOptions {
  root: string
  port?: number
  host?: string
  bucket?: string
  latency?: 'none' | 'r2'
  accessKeyId?: string
  secretAccessKey?: string
  readOnly?: boolean
  verbose?: boolean
}

export interface StandIn {
  url: string
  port: number
  close(): Promise<void>
  stats(): { requests: number; bytes: number }
  resetStats(): void
}

const DEFAULT_ROOT = fileURLToPath(new URL('../../.data/addresses/bucket', import.meta.url))
const TEMP_FILE = /\.tmp-[0-9a-f]+$/
const MAX_KEYS = 1000

class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function errorXml(code: string, message: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${xmlEscape(message)}</Message></Error>\n`
}

function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b))
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

/** The object key from the raw request path; throws 400 for anything that could leave the root. */
function keyFromSegments(segments: string[]): string {
  const decoded: string[] = []
  for (const raw of segments) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      throw new HttpError(400, 'InvalidURI', 'The key is not valid percent-encoding.')
    }
    if (
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\0') ||
      segment.includes('\\') ||
      segment.includes('/')
    ) {
      throw new HttpError(400, 'InvalidURI', 'The key is not allowed.')
    }
    decoded.push(segment)
  }
  return decoded.join('/')
}

type ByteRange = { start: number; end: number } | 'unsatisfiable' | null

/** `bytes=a-b`, `bytes=a-`, `bytes=-n`. A header that is not one of these is ignored (null), as S3 does. */
function parseRange(header: string | undefined, size: number): ByteRange {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null
  if (!match || (match[1] === '' && match[2] === '')) return null
  if (match[1] === '') {
    const n = Number(match[2])
    if (n === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(match[1])
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  if (start >= size) return 'unsatisfiable'
  if (end < start) return null
  return { start, end }
}

async function walk(root: string, directory: string, keyPrefix: string, filter: string, out: { key: string; size: number }[]) {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const key = keyPrefix + entry.name
    if (entry.isDirectory()) {
      const asPrefix = `${key}/`
      if (asPrefix.startsWith(filter) || filter.startsWith(asPrefix)) await walk(root, join(directory, entry.name), asPrefix, filter, out)
    } else if (entry.isFile() && !TEMP_FILE.test(entry.name) && key.startsWith(filter)) {
      out.push({ key, size: (await stat(join(directory, entry.name))).size })
    }
  }
}

export async function startStandIn(options: StandInOptions): Promise<StandIn> {
  const root = resolve(options.root)
  const bucket = options.bucket ?? DEFAULT_ADDRESS_BUCKET
  const host = options.host ?? '127.0.0.1'
  const authRequired = Boolean(options.accessKeyId && options.secretAccessKey)
  const stats = { requests: 0, bytes: 0 }
  await mkdir(root, { recursive: true })

  function pathFor(key: string): string {
    const full = resolve(root, key)
    if (full !== root && !full.startsWith(root + sep)) throw new HttpError(400, 'InvalidURI', 'The key leaves the bucket.')
    return full
  }

  function authenticate(req: IncomingMessage): void {
    if (!authRequired) return
    const header = req.headers.authorization
    if (!header) throw new HttpError(403, 'AccessDenied', 'Access Denied: the request is not signed.')
    const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=[0-9a-f]{64}$/.exec(
      header,
    )
    const date = req.headers['x-amz-date']
    const contentHash = req.headers['x-amz-content-sha256']
    if (!match || typeof date !== 'string' || typeof contentHash !== 'string' || typeof req.headers.host !== 'string') {
      throw new HttpError(403, 'AccessDenied', 'Access Denied: the Authorization header cannot be read.')
    }
    const [, accessKeyId, , region, signedList] = match
    const stamp = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date)
    const mismatch = new HttpError(403, 'SignatureDoesNotMatch', 'The request signature does not match.')
    if (!stamp || accessKeyId !== options.accessKeyId) throw mismatch
    const sent: Record<string, string> = {}
    for (const name of signedList.split(';')) {
      if (name === 'host' || name === 'x-amz-content-sha256') continue
      const value = req.headers[name]
      if (typeof value === 'string') sent[name] = value
      else if (Array.isArray(value)) sent[name] = value.join(', ')
    }
    const expected = signedHeaders({
      method: req.method ?? 'GET',
      url: new URL(`http://${req.headers.host}${req.url ?? '/'}`),
      headers: sent,
      payloadHash: contentHash,
      accessKeyId: options.accessKeyId as string,
      secretAccessKey: options.secretAccessKey as string,
      region,
      now: new Date(`${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:${stamp[5]}:${stamp[6]}Z`),
    }).authorization
    const a = Buffer.from(expected)
    const b = Buffer.from(header)
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw mismatch
  }

  async function reply(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    headers: Record<string, string | number>,
    body: string | Buffer | { path: string; start: number; end: number; length: number } | null,
  ): Promise<void> {
    const isHead = req.method === 'HEAD'
    const length = body === null ? 0 : typeof body === 'string' ? Buffer.byteLength(body) : Buffer.isBuffer(body) ? body.length : body.length
    const sent = isHead || status === 204 ? 0 : length
    if (options.latency === 'r2') await sleep(230 + 0.25 * (sent / 1024))
    const outHeaders: Record<string, string | number> = { ...headers }
    if (status !== 204 && outHeaders['content-length'] === undefined) outHeaders['content-length'] = length
    res.writeHead(status, outHeaders)
    if (sent === 0) res.end()
    else if (typeof body === 'string' || Buffer.isBuffer(body)) res.end(body)
    else if (body !== null) await pipeline(createReadStream(body.path, { start: body.start, end: body.end }), res)
    stats.bytes += sent
    if (options.verbose) console.log(`${req.method} ${req.url} -> ${status} (${sent} bytes)`)
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET'
    const rawUrl = req.url ?? '/'
    const queryAt = rawUrl.indexOf('?')
    const rawPath = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt)
    const query = new URLSearchParams(queryAt === -1 ? '' : rawUrl.slice(queryAt + 1))
    const [, bucketName = '', ...rest] = rawPath.split('/')

    authenticate(req)
    if (decodeURIComponent(bucketName) !== bucket) throw new HttpError(404, 'NoSuchBucket', 'The specified bucket does not exist.')
    const isList = rest.length === 0 || (rest.length === 1 && rest[0] === '')
    if ((method === 'PUT' || method === 'DELETE') && options.readOnly) {
      throw new HttpError(403, 'AccessDenied', 'Access Denied: the stand-in is read-only.')
    }

    if (isList) {
      if (method !== 'GET') throw new HttpError(405, 'MethodNotAllowed', 'Only GET lists a bucket.')
      return list(req, res, query)
    }

    const key = keyFromSegments(rest)
    const file = pathFor(key)

    if (method === 'GET' || method === 'HEAD') {
      const info = await stat(file).catch(() => null)
      if (!info || !info.isFile()) throw new HttpError(404, 'NoSuchKey', 'The specified key does not exist.')
      const etag = `"${info.size}-${Math.floor(info.mtimeMs)}"`
      const common = { etag, 'last-modified': info.mtime.toUTCString(), 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' }
      const range = method === 'GET' ? parseRange(req.headers.range, info.size) : null
      if (range === 'unsatisfiable') {
        const e = new HttpError(416, 'InvalidRange', 'The requested range is not satisfiable.')
        return reply(req, res, 416, { 'content-type': 'application/xml', 'content-range': `bytes */${info.size}` }, errorXml(e.code, e.message))
      }
      if (range) {
        const length = range.end - range.start + 1
        return reply(req, res, 206, { ...common, 'content-range': `bytes ${range.start}-${range.end}/${info.size}` }, { path: file, start: range.start, end: range.end, length })
      }
      if (method === 'HEAD') return reply(req, res, 200, { ...common, 'content-length': info.size }, null)
      return reply(req, res, 200, common, info.size === 0 ? Buffer.alloc(0) : { path: file, start: 0, end: info.size - 1, length: info.size })
    }

    if (method === 'PUT') {
      const declared = req.headers['x-amz-content-sha256']
      if (authRequired && typeof declared !== 'string') {
        throw new HttpError(403, 'AccessDenied', 'Access Denied: x-amz-content-sha256 is missing.')
      }
      const temp = `${file}.tmp-${createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 12)}`
      const hash = createHash('sha256')
      try {
        await mkdir(dirname(file), { recursive: true })
        req.on('data', (chunk: Buffer) => hash.update(chunk))
        await pipeline(req, createWriteStream(temp))
        if (authRequired && declared !== 'UNSIGNED-PAYLOAD' && declared !== hash.digest('hex')) {
          throw new HttpError(400, 'XAmzContentSHA256Mismatch', 'The provided x-amz-content-sha256 does not match what was received.')
        }
        await rename(temp, file)
      } catch (error) {
        await unlink(temp).catch(() => {})
        if (error instanceof HttpError) throw error
        throw new HttpError(409, 'InvalidRequest', 'The key cannot be written here.')
      }
      const info = await stat(file)
      return reply(req, res, 200, { etag: `"${info.size}-${Math.floor(info.mtimeMs)}"` }, null)
    }

    if (method === 'DELETE') {
      const info = await stat(file).catch(() => null)
      if (info?.isFile()) await unlink(file).catch(() => {})
      return reply(req, res, 204, {}, null)
    }

    throw new HttpError(405, 'MethodNotAllowed', 'The method is not supported.')
  }

  async function list(req: IncomingMessage, res: ServerResponse, query: URLSearchParams): Promise<void> {
    if (query.get('list-type') !== '2') throw new HttpError(400, 'InvalidArgument', 'Only list-type=2 is supported.')
    const prefix = query.get('prefix') ?? ''
    const delimiter = query.get('delimiter') ?? ''
    const requested = Number(query.get('max-keys') ?? MAX_KEYS)
    const maxKeys = Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_KEYS) : MAX_KEYS
    const tokenText = query.get('continuation-token')
    const after = tokenText ? Buffer.from(tokenText, 'base64url').toString('utf8') : null

    const found: { key: string; size: number }[] = []
    const slash = prefix.lastIndexOf('/')
    const startKey = slash === -1 ? '' : prefix.slice(0, slash + 1)
    const startDir = pathFor(startKey.replace(/\/$/, ''))
    await walk(root, startDir, startKey, prefix, found)
    found.sort((a, b) => byteCompare(a.key, b.key))

    // One sorted run of entries: objects, and one entry per common prefix.
    type Entry = { name: string; size: number | null }
    const entries: Entry[] = []
    for (const item of found) {
      const cut = delimiter ? item.key.indexOf(delimiter, prefix.length) : -1
      if (cut === -1) entries.push({ name: item.key, size: item.size })
      else {
        const common = item.key.slice(0, cut + delimiter.length)
        if (entries[entries.length - 1]?.name !== common || entries[entries.length - 1]?.size !== null) entries.push({ name: common, size: null })
      }
    }
    const remaining = after === null ? entries : entries.filter((e) => byteCompare(e.name, after) > 0)
    const page = remaining.slice(0, maxKeys)
    const truncated = remaining.length > page.length

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult><Name>${xmlEscape(bucket)}</Name><Prefix>${xmlEscape(prefix)}</Prefix>`
    if (delimiter) xml += `<Delimiter>${xmlEscape(delimiter)}</Delimiter>`
    xml += `<MaxKeys>${maxKeys}</MaxKeys><KeyCount>${page.length}</KeyCount><IsTruncated>${truncated}</IsTruncated>`
    if (truncated) xml += `<NextContinuationToken>${Buffer.from(page[page.length - 1].name).toString('base64url')}</NextContinuationToken>`
    for (const e of page) if (e.size !== null) xml += `<Contents><Key>${xmlEscape(e.name)}</Key><Size>${e.size}</Size></Contents>`
    for (const e of page) if (e.size === null) xml += `<CommonPrefixes><Prefix>${xmlEscape(e.name)}</Prefix></CommonPrefixes>`
    xml += '</ListBucketResult>\n'
    return reply(req, res, 200, { 'content-type': 'application/xml' }, xml)
  }

  const server: Server = createServer((req, res) => {
    stats.requests++
    handle(req, res).catch(async (error: unknown) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const known = error instanceof HttpError ? error : new HttpError(500, 'InternalError', 'The stand-in failed on this request.')
      if (!(error instanceof HttpError) && options.verbose) console.error(error)
      req.resume()
      await reply(req, res, known.status, { 'content-type': 'application/xml' }, errorXml(known.code, known.message)).catch(() => res.destroy())
    })
  })

  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(options.port ?? 0, host, () => {
      server.off('error', fail)
      done()
    })
  })
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://${host}:${port}`,
    port,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      }),
    stats: () => ({ ...stats }),
    resetStats() {
      stats.requests = 0
      stats.bytes = 0
    },
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      port: { type: 'string', default: '8791' },
      host: { type: 'string', default: '127.0.0.1' },
      bucket: { type: 'string', default: DEFAULT_ADDRESS_BUCKET },
      latency: { type: 'string', default: 'none' },
      'access-key': { type: 'string' },
      'secret-key': { type: 'string' },
      'read-only': { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
    },
  })
  const usage = 'Usage: node scripts/addresses/serve.ts [--root DIR] [--port 8791] [--host 127.0.0.1] [--bucket NAME] [--latency none|r2] [--access-key ID --secret-key SECRET] [--read-only] [--verbose]'
  const fail = (message: string): never => {
    console.error(`${message}\n${usage}`)
    process.exit(2)
  }
  if (values.latency !== 'none' && values.latency !== 'r2') fail('--latency must be none or r2.')
  if (Boolean(values['access-key']) !== Boolean(values['secret-key'])) fail('Give --access-key and --secret-key together.')
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port must be a port number.')

  const root = values.root ? resolve(values.root) : DEFAULT_ROOT
  const standIn = await startStandIn({
    root,
    port,
    host: values.host,
    bucket: values.bucket,
    latency: values.latency as 'none' | 'r2',
    accessKeyId: values['access-key'],
    secretAccessKey: values['secret-key'],
    readOnly: values['read-only'],
    verbose: values.verbose,
  })
  console.log(`Address stand-in listening on ${standIn.url} (bucket ${values.bucket}, root ${root})`)
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    standIn.close().then(() => process.exit(0))
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
