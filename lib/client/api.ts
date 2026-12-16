// Browser → API helper. Sends JSON (required by the CSRF guard) and attaches
// a fresh idempotency key per user action so retries don't duplicate events.
// Tags: SEC-CSRF SEC-IDEMPOTENCY
'use client'

// When this tab last changed something itself. The action refreshes the page
// on its own; RealtimeRefresh skips the echo of that same change.
let ownChangeAt = 0
export const lastOwnChange = () => ownChangeAt

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; details?: { path: string; message: string }[] }

// A request that never answers (a dropped connection after the computer slept,
// a stalled network) would otherwise leave its button "Working…" forever.
const TIMEOUT_MS = 20_000

export async function api<T = unknown>(
  path: string,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
  body: Record<string, unknown> = {},
  { idempotent = false, timeoutMs = TIMEOUT_MS }: { idempotent?: boolean; timeoutMs?: number } = {},
): Promise<ApiResult<T>> {
  const payload = idempotent ? { request_id: crypto.randomUUID(), ...body } : body
  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string; details?: { path: string; message: string }[] } }
    if (!res.ok) return { ok: false, status: res.status, message: json.error?.message ?? `Request failed (${res.status})`, details: json.error?.details }
    ownChangeAt = Date.now()
    return { ok: true, data: json.data as T }
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError') {
      return { ok: false, status: 0, message: 'The server took too long to answer. Reload to see whether it went through, then try again if needed.' }
    }
    return { ok: false, status: 0, message: 'Network error — check your connection and try again.' }
  }
}
