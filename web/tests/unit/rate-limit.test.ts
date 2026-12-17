import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRateLimiter } from '../../lib/listings/rate-limit.ts'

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
