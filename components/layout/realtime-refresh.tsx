// Live refresh on every page. Realtime is only a *signal*: on any permitted
// change we re-fetch from the server (router.refresh) — the client never
// applies a status from the event payload itself.
// Phones drop the socket when the screen sleeps and channels don't always
// rejoin, so we (re)subscribe with the current session, resubscribe on
// error/timeout with backoff, and re-fetch whenever the app returns, comes
// back online, or (re)joins — catching up on anything missed.
// This is the app's only realtime channel: new notifications are handed to
// the pop-ups (NotificationPopups) as an 'ops:notification' window event, and
// ones missed while the socket was down are fetched and handed over too.
// While the app is in the background nothing is re-fetched; one refresh runs
// when it comes back. The same goes for a tab left open with nobody using it
// (no mouse, keys, touch or scroll for IDLE_MS): page re-renders wait until
// someone is back. Help is never paused, and notifications and pop-ups always
// arrive straight away; only re-rendering the page behind them waits.
// Tags: FR-009 AC-08 (PRD §13 "Realtime events are a synchronization mechanism")
'use client'
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { getBrowserClient } from '@/lib/supabase/browser'
import { lastOwnChange } from '@/lib/client/api'

export type NotificationRow = { id: string; type: string; task_id: string | null; payload: Record<string, unknown>; created_at: string; read_at?: string | null }
export const NOTIFICATION_EVENT = 'ops:notification'

const MIN_GAP_MS = 2000 // a catch-up refresh right after another one is wasted work
const ECHO_MS = 1500 // events right after this tab's own change are its echo; the action already refreshed
const IDLE_MS = 5 * 60_000 // nobody has touched the tab for this long: hold page re-renders
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll'] as const
const neverPaused = () => window.location.pathname.startsWith('/help')

export function RealtimeRefresh({ organizationId, userId }: { organizationId: string; userId: string }) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const supabase = getBrowserClient()
    let channel: RealtimeChannel | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let attempt = 0
    let stopped = false
    let joinedOnce = false
    let stale = false // something changed while the app was in the background
    let lastRefresh = Date.now() // the page was just rendered by the server
    let lastActive = Date.now()
    const idle = () => Date.now() - lastActive > IDLE_MS && !neverPaused()
    // Newest notification this tab knows about (server time); anything newer
    // missed while the socket was down is fetched on rejoin.
    let since = -1 // not known yet: the first fetch only sets the baseline
    const at = (n: NotificationRow) => Date.parse(n.created_at) || 0

    const refresh = (force = true) => {
      if (force && Date.now() - lastOwnChange() < ECHO_MS) return
      if (document.visibilityState !== 'visible' || idle()) { stale = true; return }
      if (!force && Date.now() - lastRefresh < MIN_GAP_MS) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => { lastRefresh = Date.now(); stale = false; router.refresh() }, 300) // debounce bursts
    }

    const announce = (row: NotificationRow) => {
      since = Math.max(since, at(row))
      window.dispatchEvent(new CustomEvent<NotificationRow>(NOTIFICATION_EVENT, { detail: row }))
    }

    async function catchUp() {
      const res = await fetch('/api/notifications?per_page=10', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).catch(() => null)
      const json = res?.ok ? ((await res.json().catch(() => null)) as { data?: { items: NotificationRow[] } } | null) : null
      if (!json?.data || stopped) return
      const items = json.data.items
      if (since < 0) { since = Math.max(0, ...items.map(at)); return }
      const missed = items.filter((n) => !n.read_at && at(n) > since).reverse()
      for (const n of missed) announce(n)
    }

    async function connect() {
      if (stopped) return
      if (channel) { await supabase.removeChannel(channel); channel = null }
      // Join with the signed-in user's token so RLS lets their rows through.
      const { data } = await supabase.auth.getSession()
      if (data.session) await supabase.realtime.setAuth(data.session.access_token)
      if (stopped) return
      channel = supabase
        .channel(`org-${organizationId}-${Date.now()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `organization_id=eq.${organizationId}` }, () => refresh())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'help_requests', filter: `organization_id=eq.${organizationId}` }, () => refresh())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'help_replies' }, () => refresh())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` }, (msg: { new: unknown }) => {
          const row = msg.new as NotificationRow
          if (row?.id) announce(row)
          refresh()
        })
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            attempt = 0
            if (joinedOnce) { void catchUp(); refresh(false) } // rejoined: catch up on anything missed
            joinedOnce = true
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (stopped || retry) return
            const wait = Math.min(30_000, 1000 * 2 ** attempt++)
            retry = setTimeout(() => { retry = null; void connect() }, wait)
          }
        })
    }
    void connect()
    void catchUp() // baseline

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      lastActive = Date.now() // coming back to the tab counts as being here
      if (channel?.state !== 'joined') return void connect() // rejoin refreshes + catches up
      void catchUp() // the socket can look joined yet have slept through events
      refresh(stale)
    }
    const onOnline = () => { void connect() }
    // Back after a quiet spell: catch up once with whatever changed meanwhile.
    const onActivity = () => {
      const wasIdle = idle()
      lastActive = Date.now()
      if (wasIdle && stale) refresh(false)
    }
    // A new sign-in token (hourly) must reach the socket or RLS starts dropping events.
    const { data: auth } = supabase.auth.onAuthStateChange((event: string, session: { access_token: string } | null) => {
      if (event === 'TOKEN_REFRESHED' && session) void supabase.realtime.setAuth(session.access_token)
    })
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    for (const e of ACTIVITY) window.addEventListener(e, onActivity, { passive: true, capture: true })
    return () => {
      for (const e of ACTIVITY) window.removeEventListener(e, onActivity, { capture: true })
      stopped = true
      if (timer.current) clearTimeout(timer.current)
      if (retry) clearTimeout(retry)
      auth.subscription.unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [organizationId, userId, router])

  return null
}
