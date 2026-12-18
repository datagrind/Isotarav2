import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createS3Client, S3Error, s3ConfigFromEnv, signedHeaders } from '../../lib/listings/addresses/s3.ts'
import type { S3Config } from '../../lib/listings/addresses/s3.ts'
import { startStandIn } from '../../scripts/addresses/serve.ts'

// --- the signer against the examples of AWS "Signature Calculations for the Authorization Header" ---

const AWS = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  now: new Date('2013-05-24T00:00:00Z'),
}
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

function signatureOf(headers: Record<string, string>): string {
  const match = /Signature=([0-9a-f]{64})$/.exec(headers.authorization)
  assert.ok(match, 'authorization carries a signature')
  return match[1]
}

test('signer: AWS example GET Object with a Range header', () => {
  const headers = signedHeaders({
    ...AWS,
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    headers: { Range: 'bytes=0-9' },
    payloadHash: EMPTY,
  })
  assert.equal(signatureOf(headers), 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
  assert.match(headers.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,/)
  assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, /)
})

test('signer: AWS example PUT Object (encoded key, storage class, body)', () => {
  const body = 'Welcome to Amazon S3.'
  const headers = signedHeaders({
    ...AWS,
    method: 'PUT',
    url: new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'),
    headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
    payloadHash: createHash('sha256').update(body).digest('hex'),
  })
  assert.equal(signatureOf(headers), '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
})

test('signer: AWS example GET Bucket lifecycle', () => {
  const headers = signedHeaders({
    ...AWS,
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/?lifecycle'),
    headers: {},
    payloadHash: EMPTY,
  })
  assert.equal(signatureOf(headers), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543')
})

test('signer: AWS example GET Bucket (List Objects)', () => {
  const headers = signedHeaders({
    ...AWS,
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
    headers: {},
    payloadHash: EMPTY,
  })
  assert.equal(signatureOf(headers), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7')
})

test('signer keeps an x-amz-date it is given', () => {
  const headers = signedHeaders({
    ...AWS,
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    headers: { 'x-amz-date': '20130524T000000Z', Range: 'bytes=0-9' },
    payloadHash: EMPTY,
    now: new Date('2030-01-01T00:00:00Z'),
  })
  assert.equal(signatureOf(headers), 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
})

// --- s3ConfigFromEnv ---

test('s3ConfigFromEnv reads the endpoint, the bucket and the keys', () => {
  assert.deepEqual(s3ConfigFromEnv({ R2_ENDPOINT: 'http://127.0.0.1:8791/' }), {
    endpoint: 'http://127.0.0.1:8791',
    bucket: 'isotara-addresses',
    region: 'auto',
  })
  assert.deepEqual(s3ConfigFromEnv({ R2_ACCOUNT_ID: 'abc123', R2_BUCKET: 'other', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'secret' }), {
    endpoint: 'https://abc123.r2.cloudflarestorage.com',
    bucket: 'other',
    region: 'auto',
    accessKeyId: 'id',
    secretAccessKey: 'secret',
  })
  assert.equal(s3ConfigFromEnv({ R2_ENDPOINT: 'http://x:1', R2_ACCOUNT_ID: 'abc' })?.endpoint, 'http://x:1')
})

test('s3ConfigFromEnv is null when the store is off, and throws on one key only', () => {
  assert.equal(s3ConfigFromEnv({}), null)
  assert.equal(s3ConfigFromEnv({ R2_BUCKET: 'x', R2_ACCESS_KEY_ID: 'id' }), null)
  assert.throws(() => s3ConfigFromEnv({ R2_ENDPOINT: 'http://x:1', R2_ACCESS_KEY_ID: 'id' }), /both/)
  assert.throws(() => s3ConfigFromEnv({ R2_ACCOUNT_ID: 'a', R2_SECRET_ACCESS_KEY: 'topsecret' }), (error: Error) => !error.message.includes('topsecret'))
})

// --- the client against the stand-in ---

const KEYS = { accessKeyId: 'TESTKEYID', secretAccessKey: 'test-secret-value' }
const BUCKET = 'isotara-addresses'
const PARQUET = 'addresses/v=2026-12-16.0/state=CA/county=06067/part-0.parquet'

async function withStandIn(
  options: { signed?: boolean; readOnly?: boolean },
  run: (ctx: { url: string; root: string; standIn: Awaited<ReturnType<typeof startStandIn>> }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'address-s3-'))
  const standIn = await startStandIn({ root, port: 0, readOnly: options.readOnly, ...(options.signed ? KEYS : {}) })
  try {
    await run({ url: standIn.url, root, standIn })
  } finally {
    await standIn.close()
    await rm(root, { recursive: true, force: true })
  }
}

function configFor(url: string, signed: boolean, secret = KEYS.secretAccessKey): S3Config {
  return { endpoint: url, bucket: BUCKET, region: 'auto', ...(signed ? { accessKeyId: KEYS.accessKeyId, secretAccessKey: secret } : {}) }
}

for (const signed of [false, true]) {
  test(`round trip against the stand-in (${signed ? 'signed' : 'unsigned'})`, async () => {
    await withStandIn({ signed }, async ({ url, standIn }) => {
      const s3 = createS3Client(configFor(url, signed), { listPageSize: 2, retries: 0 })
      const payload = new Uint8Array(1000).map((_, i) => i % 251)

      assert.equal(await s3.get(PARQUET), null)
      assert.equal(await s3.head(PARQUET), null)

      await s3.put(PARQUET, payload)
      await s3.put('addresses/v=2026-12-16.0/state=CA/manifest.json', '{"a":"é & <b>"}\n', { contentType: 'application/json' })
      await s3.put('addresses/v=2026-12-16.0/state=CA/county=06001/part-0.parquet', 'x')
      await s3.put('addresses/v=2026-12-16.0/state=NV/county=32003/part-0.parquet', 'yy')
      await s3.put('current.json', '{"release":"2026-12-16.0"}\n')

      const whole = await s3.get(PARQUET)
      assert.deepEqual(whole?.bytes, payload)
      assert.equal(whole?.size, 1000)
      assert.ok(whole?.etag)

      const middle = await s3.get(PARQUET, { range: { start: 10, end: 20 } })
      assert.deepEqual(middle?.bytes, payload.slice(10, 20))
      assert.equal(middle?.size, 1000)
      const tail = await s3.get(PARQUET, { range: { suffix: 8 } })
      assert.deepEqual(tail?.bytes, payload.slice(992))
      assert.equal(tail?.size, 1000)
      const past = await s3.get(PARQUET, { range: { start: 990, end: 5000 } })
      assert.deepEqual(past?.bytes, payload.slice(990))

      assert.deepEqual(await s3.head(PARQUET), { size: 1000, etag: whole?.etag })
      assert.equal(new TextDecoder().decode((await s3.get('addresses/v=2026-12-16.0/state=CA/manifest.json'))?.bytes), '{"a":"é & <b>"}\n')

      await assert.rejects(s3.get(PARQUET, { range: { start: 5000, end: 6000 } }), (e: unknown) => e instanceof S3Error && e.status === 416 && e.code === 'InvalidRange')

      // prefix, pages of two
      const all = await s3.list('addresses/v=2026-12-16.0/state=CA/')
      assert.deepEqual(
        all.objects.map((o) => o.key),
        [
          'addresses/v=2026-12-16.0/state=CA/county=06001/part-0.parquet',
          PARQUET,
          'addresses/v=2026-12-16.0/state=CA/manifest.json',
        ],
      )
      assert.deepEqual(all.objects.map((o) => o.size), [1, 1000, 16 + 1])
      assert.deepEqual(all.prefixes, [])

      // delimiter
      const states = await s3.list('addresses/v=2026-12-16.0/', { delimiter: '/' })
      assert.deepEqual(states.prefixes, ['addresses/v=2026-12-16.0/state=CA/', 'addresses/v=2026-12-16.0/state=NV/'])
      assert.deepEqual(states.objects, [])
      const top = await s3.list('', { delimiter: '/' })
      assert.deepEqual(top.prefixes, ['addresses/'])
      assert.deepEqual(top.objects.map((o) => o.key), ['current.json'])
      const counties = await s3.list('addresses/v=2026-12-16.0/state=CA/', { delimiter: '/' })
      assert.deepEqual(counties.prefixes, ['addresses/v=2026-12-16.0/state=CA/county=06001/', 'addresses/v=2026-12-16.0/state=CA/county=06067/'])
      assert.deepEqual(counties.objects.map((o) => o.key), ['addresses/v=2026-12-16.0/state=CA/manifest.json'])

      // paging on the wire: 5 objects, 2 per page
      const everything = await s3.list('')
      assert.equal(everything.objects.length, 5)

      await s3.delete(PARQUET)
      await s3.delete(PARQUET) // deleting a missing key is not an error
      assert.equal(await s3.get(PARQUET), null)
      assert.equal(await s3.head(PARQUET), null)
      assert.equal((await s3.list('addresses/v=2026-12-16.0/state=CA/')).objects.length, 2)

      assert.ok(standIn.stats().requests > 10)
    })
  })
}

test('the stand-in pages a list with continuation tokens (raw requests, max-keys)', async () => {
  await withStandIn({}, async ({ url, root }) => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) await writeFile(join(root, name), name)
    const pageOne = await (await fetch(`${url}/${BUCKET}?list-type=2&max-keys=2`)).text()
    assert.match(pageOne, /<IsTruncated>true<\/IsTruncated>/)
    assert.deepEqual([...pageOne.matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]), ['a', 'b'])
    const token = /<NextContinuationToken>(.*?)<\/NextContinuationToken>/.exec(pageOne)?.[1] as string
    const pageTwo = await (await fetch(`${url}/${BUCKET}?list-type=2&max-keys=2&continuation-token=${token}`)).text()
    assert.deepEqual([...pageTwo.matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]), ['c', 'd'])
  })
})

test('the stand-in answers range reads with 206, Content-Range and 416', async () => {
  await withStandIn({}, async ({ url, root }) => {
    await mkdir(join(root, 'dir'))
    await writeFile(join(root, 'dir', 'f.bin'), '0123456789')
    const get = (range: string) => fetch(`${url}/${BUCKET}/dir/f.bin`, { headers: { range } })
    const a = await get('bytes=2-5')
    assert.equal(a.status, 206)
    assert.equal(a.headers.get('content-range'), 'bytes 2-5/10')
    assert.equal(await a.text(), '2345')
    const b = await get('bytes=7-')
    assert.equal(await b.text(), '789')
    const c = await get('bytes=-3')
    assert.equal(c.headers.get('content-range'), 'bytes 7-9/10')
    const d = await get('bytes=10-12')
    assert.equal(d.status, 416)
    assert.equal(d.headers.get('content-range'), 'bytes */10')
    assert.match(await d.text(), /<Code>InvalidRange<\/Code>/)
    assert.equal((await fetch(`${url}/wrong-bucket/dir/f.bin`)).status, 404)
    assert.match(await (await fetch(`${url}/wrong-bucket/dir/f.bin`)).text(), /<Code>NoSuchBucket<\/Code>/)
    assert.match(await (await fetch(`${url}/${BUCKET}/dir/none.bin`)).text(), /<Code>NoSuchKey<\/Code>/)
  })
})

test('a wrong secret gives S3Error 403 SignatureDoesNotMatch; no keys gives AccessDenied', async () => {
  await withStandIn({ signed: true }, async ({ url }) => {
    const good = createS3Client(configFor(url, true), { retries: 0 })
    await good.put('k', 'v')
    const bad = createS3Client(configFor(url, true, 'not-the-secret'), { retries: 0 })
    await assert.rejects(bad.get('k'), (e: unknown) => {
      assert.ok(e instanceof S3Error)
      assert.equal(e.status, 403)
      assert.equal(e.code, 'SignatureDoesNotMatch')
      assert.ok(!e.message.includes('not-the-secret'))
      return true
    })
    await assert.rejects(bad.put('k', 'w'), (e: unknown) => e instanceof S3Error && e.code === 'SignatureDoesNotMatch')
    const unsigned = createS3Client(configFor(url, false), { retries: 0 })
    await assert.rejects(unsigned.get('k'), (e: unknown) => e instanceof S3Error && e.status === 403 && e.code === 'AccessDenied')
    assert.equal(new TextDecoder().decode((await good.get('k'))?.bytes), 'v')
  })
})

test('the stand-in refuses a body that does not match x-amz-content-sha256', async () => {
  await withStandIn({ signed: true }, async ({ url }) => {
    const lying: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers)
      return fetch(input, { ...init, body: new TextEncoder().encode('tampered!!'), headers })
    }
    const s3 = createS3Client(configFor(url, true), { fetch: lying, retries: 0 })
    await assert.rejects(s3.put('k', 'original'), (e: unknown) => e instanceof S3Error && e.code === 'XAmzContentSHA256Mismatch')
    assert.equal(await createS3Client(configFor(url, true)).get('k'), null)
  })
})

test('--read-only refuses put and delete but still reads', async () => {
  await withStandIn({ readOnly: true }, async ({ url, root }) => {
    await writeFile(join(root, 'there'), 'abc')
    const s3 = createS3Client(configFor(url, false), { retries: 0 })
    await assert.rejects(s3.put('new', 'x'), (e: unknown) => e instanceof S3Error && e.status === 403 && e.code === 'AccessDenied')
    await assert.rejects(s3.delete('there'), (e: unknown) => e instanceof S3Error && e.status === 403 && e.code === 'AccessDenied')
    assert.equal(new TextDecoder().decode((await s3.get('there'))?.bytes), 'abc')
    assert.equal(await s3.get('new'), null)
  })
})

function rawStatus(url: string, method: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const req = request({ host: target.hostname, port: target.port, method, path }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(method === 'PUT' ? 'evil' : undefined)
  })
}

test('a key can never leave the root', async () => {
  await withStandIn({}, async ({ url, root }) => {
    const outside = join(root, '..', 'address-s3-outside.txt')
    await writeFile(outside, 'secret').catch(() => {})
    for (const path of [
      `/${BUCKET}/../address-s3-outside.txt`,
      `/${BUCKET}/%2e%2e/address-s3-outside.txt`,
      `/${BUCKET}/a/..%2f..%2faddress-s3-outside.txt`,
      `/${BUCKET}/%2fetc/passwd`,
      `/${BUCKET}//etc/passwd`,
      `/${BUCKET}/a%5c..%5cb`,
      `/${BUCKET}/a%00b`,
      `/${BUCKET}/%zz`,
    ]) {
      assert.equal(await rawStatus(url, 'GET', path), 400, `GET ${path}`)
    }
    assert.equal(await rawStatus(url, 'PUT', `/${BUCKET}/%2e%2e/address-s3-outside.txt`), 400)
    assert.equal(await rawStatus(url, 'DELETE', `/${BUCKET}/../address-s3-outside.txt`), 400)
    assert.equal(await readFile(outside, 'utf8'), 'secret')
    await rm(outside, { force: true })
  })
})

test('stats() counts requests and response bytes, and resets', async () => {
  await withStandIn({}, async ({ url, standIn }) => {
    const s3 = createS3Client(configFor(url, false), { retries: 0 })
    await s3.put('f', new Uint8Array(500))
    s3.resetStats()
    standIn.resetStats()
    await s3.get('f')
    await s3.get('f', { range: { start: 0, end: 100 } })
    await s3.head('f')
    assert.deepEqual(s3.stats(), { requests: 3, bytes: 600 })
    assert.deepEqual(standIn.stats(), { requests: 3, bytes: 600 })
    s3.resetStats()
    assert.deepEqual(s3.stats(), { requests: 0, bytes: 0 })
  })
})

test('get and head retry once on a 5xx answer or a network error; put does not', async () => {
  let calls = 0
  const flaky: typeof fetch = async () => {
    calls++
    if (calls === 1) return new Response('<Error><Code>InternalError</Code></Error>', { status: 503 })
    if (calls === 2) throw new TypeError('fetch failed')
    return new Response('ok', { status: 200, headers: { etag: '"e"' } })
  }
  const s3 = createS3Client({ endpoint: 'http://x.invalid', bucket: 'b', region: 'auto' }, { fetch: flaky, retries: 2 })
  assert.equal(new TextDecoder().decode((await s3.get('k'))?.bytes), 'ok')
  assert.equal(calls, 3)

  calls = 0
  const down = createS3Client({ endpoint: 'http://x.invalid', bucket: 'b', region: 'auto' }, { fetch: async () => { calls++; return new Response('<Error><Code>SlowDown</Code></Error>', { status: 503 }) } })
  await assert.rejects(down.get('k'), (e: unknown) => e instanceof S3Error && e.status === 503 && e.code === 'SlowDown')
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(down.put('k', 'x'), S3Error)
  assert.equal(calls, 1)
})
