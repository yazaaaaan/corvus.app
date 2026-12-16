'use client'
// Meetings interactions: sync now, pick a day, mark a past meeting's outcome.
// The database re-checks every permission.  Tags: MEETINGS
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { showNavProgress } from '@/lib/client/nav'

export function SyncNowButton() {
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  return (
    <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={async () => {
      setBusy(true)
      const res = await api<{ skipped?: string; new?: number }>('/api/meetings/sync', 'POST')
      setBusy(false)
      if (!res.ok) return toast(res.message, 'error')
      if (res.data.skipped) return toast(res.data.skipped, 'error')
      toast(res.data.new ? `${res.data.new} new ${res.data.new === 1 ? 'booking' : 'bookings'}` : 'Up to date')
      refresh()
    }}>{busy ? 'Syncing…' : 'Sync now'}</button>
  )
}

/** Quiet background refresh when Meetings opens (skipped if synced in the last 2 minutes). */
export function AutoSync() {
  const [, refresh] = useRefresh()
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return
    ran.current = true
    void api<{ skipped?: string }>('/api/meetings/sync', 'POST', { if_stale: true }).then((res) => {
      if (res.ok && !res.data.skipped) refresh()
    })
  }, [refresh])
  return null
}

export function DayPicker({ date }: { date: string }) {
  const router = useRouter()
  const [loading, start] = useTransition()
  return (
    <input
      type="date"
      aria-label="Pick a day"
      aria-busy={loading}
      className={`input w-auto min-h-9 py-1 md:min-h-8 ${loading ? 'opacity-60' : ''}`}
      value={date}
      onChange={(e) => { const d = e.target.value; if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { showNavProgress(); start(() => router.push(`/meetings?date=${d}`)) } }}
    />
  )
}

export function OutcomeButtons({ id, outcome }: { id: string; outcome: 'held' | 'no_show' | null }) {
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  async function set(next: 'held' | 'no_show' | null) {
    setBusy(true)
    const res = await api(`/api/meetings/${id}/outcome`, 'POST', { outcome: next })
    setBusy(false)
    if (!res.ok) return toast(res.message, 'error')
    refresh()
  }
  const btn = (v: 'held' | 'no_show', label: string) => (
    <button type="button" disabled={busy} aria-pressed={outcome === v}
      className={`btn-sm ${outcome === v ? 'btn-primary' : 'btn-secondary'}`}
      onClick={() => set(outcome === v ? null : v)}>{label}</button>
  )
  return <div className="flex gap-2">{btn('held', 'Held')}{btn('no_show', 'No-show')}</div>
}
