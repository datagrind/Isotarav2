import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trustedProxyHops } from '../../lib/listings/config.ts'
import { clientAddress, createRateLimiter } from '../../lib/listings/rate-limit.ts'

test('allows up to the limit, then refuses with a retry time', () => {
  let time = 1000
  const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => time })
  for (let index = 0; index < 3; index += 1) assert.equal(limiter.check('a').ok, true)
  const refused = limiter.check('a')
  assert.equal(refused.ok, false)
  assert.equal(refused.retryAfterSeconds, 60)
  time += 20_000
  assert.equal(limiter.check('a').retryAfterSeconds, 40)
})

test('keys are counted separately', () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 })
  assert.equal(limiter.check('a').ok, true)
  assert.equal(limiter.check('b').ok, true)
  assert.equal(limiter.check('a').ok, false)
})

test('a new window starts when the old one ends', () => {
  let time = 0
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => time })
  assert.equal(limiter.check('a').ok, true)
  assert.equal(limiter.check('a').ok, false)
  time = 1000
  assert.equal(limiter.check('a').ok, true)
})

test('clientAddress takes the entry our own proxy wrote, not what the client sent', () => {
  assert.equal(clientAddress('203.0.113.9', 1), '203.0.113.9')
  // A client that sends its own X-Forwarded-For only adds entries on the left.
  assert.equal(clientAddress('1.2.3.4, 203.0.113.9', 1), '203.0.113.9')
  assert.equal(clientAddress('9.9.9.9,8.8.8.8 ,  203.0.113.9', 1), '203.0.113.9')
  // Two proxies of ours: the visitor is the second entry from the right.
  assert.equal(clientAddress('1.2.3.4, 203.0.113.9, 10.0.0.2', 2), '203.0.113.9')
})

test('clientAddress falls back to one shared key when the header cannot be trusted', () => {
  assert.equal(clientAddress('1.2.3.4', 0), 'direct')
  assert.equal(clientAddress(null, 1), 'unknown')
  assert.equal(clientAddress('', 1), 'unknown')
  assert.equal(clientAddress(' , ', 1), 'unknown')
  assert.equal(clientAddress('203.0.113.9', 2), 'unknown')
  assert.equal(clientAddress('203.0.113.9', 1.5), 'direct')
})

test('trustedProxyHops reads LISTINGS_TRUSTED_PROXY_HOPS and defaults to 1', () => {
  const before = process.env.LISTINGS_TRUSTED_PROXY_HOPS
  try {
    delete process.env.LISTINGS_TRUSTED_PROXY_HOPS
    assert.equal(trustedProxyHops(), 1)
    for (const [raw, expected] of [['0', 0], ['2', 2], [' 3 ', 3], ['-1', 1], ['9', 1], ['two', 1], ['1.5', 1]] as const) {
      process.env.LISTINGS_TRUSTED_PROXY_HOPS = raw
      assert.equal(trustedProxyHops(), expected, raw)
    }
  } finally {
    if (before === undefined) delete process.env.LISTINGS_TRUSTED_PROXY_HOPS
    else process.env.LISTINGS_TRUSTED_PROXY_HOPS = before
  }
})
