'use client'
// Tags: FR-008
import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { IconTrash } from '@/components/ui/icons'
import { Swipeable } from '@/components/ui/swipe'
import { useRefresh } from '@/lib/client/use-refresh'

export function OpenNotification({ id, href, unread }: { id: string; href: string; unread: boolean }) {
  const router = useRouter()
  const [marking, setMarking] = useState(false)
  const [navigating, start] = useTransition()
  const opening = marking || navigating
  return (
    <button
      className="btn-secondary min-h-10 md:min-h-8 px-3 py-1"
      disabled={opening}
      aria-busy={opening}
      onClick={async () => {
        setMarking(true)
        if (unread) await api(`/api/notifications/${id}/read`) // first, so the next page shows the new badge
        setMarking(false)
        start(() => router.push(href))
      }}
    >
      {opening ? 'Opening…' : 'Open'}
    </button>
  )
}

function BulkButton({ className, label, path, done }: { className: string; label: string; path: string; done: string }) {
  const [working, setWorking] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  return (
    <button className={className} disabled={busy} aria-busy={busy} onClick={async () => {
      setWorking(true)
      const r = await api(path)
      setWorking(false)
      toast(r.ok ? done : r.message, r.ok ? 'success' : 'error')
      refresh()
    }}>
      {busy ? 'Working…' : label}
    </button>
  )
}

export function MarkAllRead() {
  return <BulkButton className="btn-secondary" label="Mark all as read" path="/api/notifications/read-all" done="All marked as read" />
}

/** One notification: swipe sideways (or tap the bin) to delete, with Undo. */
export function NotificationRow({ id, unread, highlight = false, children }: { id: string; unread: boolean; highlight?: boolean; children: React.ReactNode }) {
  const [, refresh] = useRefresh()
  const [deleted, setDeleted] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  async function remove() {
    setDeleted(true)
    const r = await api(`/api/notifications/${id}/delete`)
    if (!r.ok) return setDeleted(false)
    timer.current = setTimeout(() => refresh(), 6000) // drop the Undo row after a moment
  }
  async function undo() {
    if (timer.current) clearTimeout(timer.current)
    const r = await api(`/api/notifications/${id}/restore`)
    if (r.ok) { setDeleted(false); refresh() }
  }

  if (deleted) {
    return (
      <li className="rise-in flex items-center justify-between gap-3 px-5 py-3 text-sm text-ink-soft">
        Notification deleted
        <button type="button" className="btn-ghost btn-sm font-semibold text-brand" onClick={undo}>Undo</button>
      </li>
    )
  }
  return (
    <li>
      <Swipeable onSwipe={remove} label="Delete">
        <div className={`relative flex flex-wrap items-start justify-between gap-2 p-3 pl-5 ${highlight ? 'border-l-4 border-info bg-info-soft' : unread ? 'bg-info-soft/40' : ''}`}>
          {unread && <span className="absolute top-[1.15rem] left-2 size-1.5 rounded-full bg-info" aria-label="Unread" />}
          {children}
          <button type="button" className="icon-btn hover:text-danger" aria-label="Delete notification" title="Delete" onClick={remove}>
            <IconTrash className="size-4" />
          </button>
        </div>
      </Swipeable>
    </li>
  )
}

export function DeleteAllRead() {
  return <BulkButton className="btn-ghost text-danger" label="Delete all read" path="/api/notifications/delete-read" done="Read notifications deleted" />
}
