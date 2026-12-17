// A small fixed-window rate limiter, the same idea as limit() in server/api.ts.
//
// It keeps its counters in memory, so it is PER PROCESS: each server instance counts on its own
// and a restart forgets everything. TODO: replace it with a durable limiter (a database table or
// an edge store) before traffic is spread over several instances.
// Pure: no framework imports, so Node tests load it directly.

export type RateLimiter = {
  check(key: string): { ok: boolean; retryAfterSeconds: number }
}

export function createRateLimiter(options: { limit: number; windowMs: number; now?: () => number }): RateLimiter {
  const now = options.now ?? Date.now
  const windows = new Map<string, { count: number; until: number }>()
  return {
    check(key) {
      const at = now()
      for (const [other, window] of windows) if (window.until <= at) windows.delete(other)
      const window = windows.get(key) ?? { count: 0, until: at + options.windowMs }
      windows.set(key, window)
      window.count += 1
      if (window.count > options.limit) {
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((window.until - at) / 1000)) }
      }
      return { ok: true, retryAfterSeconds: 0 }
    },
  }
}

/**
 * The address to count a visitor by, taken from the `X-Forwarded-For` header.
 *
 * Every proxy appends the address it received the request from. Only the LAST `trustedHops`
 * entries were therefore written by our own infrastructure; anything to their left was sent by
 * the client and can say whatever the client likes. With one proxy in front of the app (the
 * default; it is what Vercel and most hosts provide) the visitor is the last entry.
 *
 * `trustedHops` 0 means the app is reached directly, so nothing in the header can be trusted and
 * all visitors share one key. A header with fewer entries than `trustedHops` is treated the same.
 */
export function clientAddress(forwardedFor: string | null | undefined, trustedHops: number): string {
  if (!Number.isInteger(trustedHops) || trustedHops < 1) return 'direct'
  const entries = (forwardedFor ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  return entries.length >= trustedHops ? entries[entries.length - trustedHops]! : 'unknown'
}
