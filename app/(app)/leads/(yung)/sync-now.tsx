'use client'
// "Sync now" for Yung. OPS can't reach the laptop, so this leaves a request;
// the laptop's sync script checks every 10 s and pushes a fresh snapshot. We
// re-check the page until the new snapshot arrives, or give up after 45 s
// (the laptop is asleep, off or offline).  Tags: LEADS UX-STATES
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'

const GIVE_UP_MS = 45_000
const CHECK_MS = 3_000

export function YungSyncNow({ lastPushAt }: { lastPushAt: string | null }) {
  const [, refresh] = useRefresh()
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  const [asking, setAsking] = useState(false)
  const lastSeen = useRef(lastPushAt)

  // The new snapshot is on screen.
  useEffect(() => {
    if (waitingSince !== null && lastPushAt && lastPushAt !== lastSeen.current) {
      setWaitingSince(null)
      toast('Yung synced')
    }
    lastSeen.current = lastPushAt
  }, [lastPushAt, waitingSince])

  // While waiting: re-check every few seconds, then give up.
  useEffect(() => {
    if (waitingSince === null) return
    const id = setInterval(() => {
      if (Date.now() - waitingSince > GIVE_UP_MS) {
        setWaitingSince(null)
        toast('The laptop didn’t answer: it’s probably asleep, off or offline. OPS is showing the last snapshot; it updates when the laptop is back.', 'error')
      } else refresh()
    }, CHECK_MS)
    return () => clearInterval(id)
  }, [waitingSince, refresh])

  const busy = asking || waitingSince !== null
  return (
    <button type="button" className="btn-secondary btn-sm" disabled={busy} aria-busy={busy} onClick={async () => {
      setAsking(true)
      const res = await api('/api/leads/sync-now', 'POST')
      setAsking(false)
      if (!res.ok) return toast(res.message, 'error')
      lastSeen.current = lastPushAt
      setWaitingSince(Date.now())
    }}>
      {busy ? 'Syncing…' : 'Sync now'}
    </button>
  )
}
