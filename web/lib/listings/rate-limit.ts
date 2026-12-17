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
