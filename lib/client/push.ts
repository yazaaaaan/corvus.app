// Browser side of Web Push: subscribe this device and register it with the
// server, or forget it (sign-out). Needs notification permission first.
// Tags: FR-008
'use client'
import { api } from '@/lib/client/api'

export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function decodeKey(base64url: string) {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a || a.byteLength !== b.length) return false
  const x = new Uint8Array(a)
  return x.every((v, i) => v === b[i])
}

/** Human name for this browser/device, e.g. "Chrome on Windows (app)". */
export function deviceLabel() {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device'
  const app = window.matchMedia('(display-mode: standalone)').matches ? ' (app)' : ''
  return `${browser} on ${os}${app}`
}

/** This browser's current push endpoint, if subscribed. */
export async function currentEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription())?.endpoint ?? null
}

/** Subscribe (or refresh) this device for push. Returns true when the server has it. */
export async function syncPush(vapidKey: string | null): Promise<boolean> {
  if (!vapidKey || !pushSupported() || Notification.permission !== 'granted') return false
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    const reg = await navigator.serviceWorker.ready
    const key = decodeKey(vapidKey)
    let sub = await reg.pushManager.getSubscription()
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe() // server keys were rotated
      sub = null
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    const r = await api('/api/push/subscriptions', 'POST', { ...(sub.toJSON() as Record<string, unknown>), device: deviceLabel() })
    return r.ok
  } catch {
    return false
  }
}

/** Stop pushes to this device for the signed-in user (best effort, bounded). */
export async function forgetPush() {
  if (!pushSupported()) return
  const work = (async () => {
    const reg = await navigator.serviceWorker.getRegistration('/')
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return
    await api('/api/push/subscriptions', 'DELETE', { endpoint: sub.endpoint })
    await sub.unsubscribe()
  })().catch(() => {})
  await Promise.race([work, new Promise((r) => setTimeout(r, 2500))])
}
