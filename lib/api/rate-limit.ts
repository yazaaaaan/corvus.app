// Best-effort, per-instance sliding-window limiter.            Tags: SEC-ABUSE
// Serverless instances don't share memory, so this blunts accidental floods
// and naive scripts; it is not a substitute for platform/WAF rate limiting
// (see docs/SECURITY.md). Supabase Auth applies its own login rate limits.
const WINDOW_MS = 60_000
const MAX_KEYS = 10_000
const hits = new Map<string, number[]>()

export function rateLimit(key: string, limit: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= limit) {
    hits.set(key, recent)
    return false
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > MAX_KEYS) {
    // Drop the oldest keys to bound memory.
    for (const k of hits.keys()) {
      hits.delete(k)
      if (hits.size <= MAX_KEYS / 2) break
    }
  }
  return true
}
