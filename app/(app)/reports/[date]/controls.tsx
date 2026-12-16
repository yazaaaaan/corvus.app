'use client'
// End-of-day closure with carry-forward selection; audited reopen.
// Tags: FR-011 FR-012 AC-10 AC-11 UX-CONFIRM
import { useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { STATUS_META } from '@/lib/tasks/labels'
import type { TaskStatus } from '@/lib/types'
import { ActionDialog } from '@/components/ui/action-dialog'
import { Notice } from '@/components/ui/states'
import { useRefresh } from '@/lib/client/use-refresh'

type Unfinished = { task_id: string; title: string; status: TaskStatus; owner: string }

export function CloseReportForm({ date, defaultCarryDate, unfinished }: { date: string; defaultCarryDate: string; unfinished: Unfinished[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [carry, setCarry] = useState<Record<string, string>>(() => Object.fromEntries(unfinished.map((u) => [u.task_id, defaultCarryDate])))
  const [selected, setSelected] = useState<Record<string, boolean>>(() => Object.fromEntries(unfinished.map((u) => [u.task_id, true])))
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const form = useRef<HTMLFormElement>(null)

  async function close() {
    if (!form.current) return
    const fd = new FormData(form.current)
    setBusy(true)
    setError(null)
    const res = await api(`/api/reports/${date}/close`, 'POST', {
      summary: fd.get('summary') ?? '',
      blockers: fd.get('blockers') ?? '',
      notes: fd.get('notes') ?? '',
      carry_forward: unfinished.filter((u) => selected[u.task_id]).map((u) => ({ task_id: u.task_id, date: carry[u.task_id] })),
    })
    setBusy(false)
    dialog.current?.close()
    if (!res.ok) return setError(res.details?.map((d) => d.message).join(' · ') || res.message)
    toast(`Day closed: ${date}`)
    refresh()
  }

  return (
    <section className="card space-y-4" aria-labelledby="close-h">
      <h2 id="close-h" className="h2">Close this day</h2>
      <form ref={form} className="space-y-4" onSubmit={(e) => { e.preventDefault(); dialog.current?.showModal() }}>
        {unfinished.length > 0 && (
          <fieldset>
            <legend className="label">Carry forward unfinished work</legend>
            <p className="hint mb-2">Moves the planned date only — status and history are preserved, and this day&apos;s snapshot keeps the original plan.</p>
            <ul className="space-y-2">
              {unfinished.map((u) => (
                <li key={u.task_id} className="flex flex-wrap items-center gap-2 text-sm">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={!!selected[u.task_id]} onChange={(e) => setSelected((s) => ({ ...s, [u.task_id]: e.target.checked }))} />
                    <span className="truncate">{u.title}</span>
                    <span className="muted whitespace-nowrap">· {u.owner} · {STATUS_META[u.status].label}</span>
                  </label>
                  <label className="sr-only" htmlFor={`cf-${u.task_id}`}>Carry-forward date for {u.title}</label>
                  <input id={`cf-${u.task_id}`} type="date" min={defaultCarryDate} className="input w-40" disabled={!selected[u.task_id]} value={carry[u.task_id]} onChange={(e) => setCarry((c) => ({ ...c, [u.task_id]: e.target.value }))} />
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label htmlFor="r-sum" className="label">Summary</label><textarea id="r-sum" name="summary" rows={3} maxLength={10000} className="input" /></div>
          <div><label htmlFor="r-blk" className="label">Blockers / reasons for delay</label><textarea id="r-blk" name="blockers" rows={3} maxLength={10000} className="input" /></div>
          <div><label htmlFor="r-not" className="label">Founder notes</label><textarea id="r-not" name="notes" rows={3} maxLength={10000} className="input" /></div>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="btn-primary" disabled={busy} aria-busy={busy}>{busy ? 'Closing…' : 'Close day…'}</button>
      </form>
      <dialog ref={dialog} aria-labelledby="close-confirm-h" className="sheet p-5 sm:w-[min(28rem,calc(100vw-2rem))]">
        <h2 id="close-confirm-h" className="h2">Close {date}?</h2>
        <p className="muted mt-2">A snapshot of every task&apos;s status is frozen now, then all of this day&apos;s tasks are removed from the lists (except ones you carry forward). No new tasks can be added to a closed day; reopening requires a reason and is audited.</p>
        <div className="sheet-actions mt-4">
          <button className="btn-ghost" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="btn-primary" disabled={busy} aria-busy={busy} onClick={close}>{busy ? 'Closing…' : 'Close day'}</button>
        </div>
      </dialog>
    </section>
  )
}

export function ReopenReport({ date }: { date: string }) {
  return (
    <ActionDialog
      trigger="Reopen day"
      title={`Reopen ${date}?`}
      description="The closed snapshot is preserved. Your reason is recorded in the audit log; closing again creates a new version."
      confirmLabel="Reopen"
      confirmClass="btn-danger"
      fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
      onConfirm={async (v) => {
        const r = await api(`/api/reports/${date}/reopen`, 'POST', { reason: v.reason })
        if (!r.ok) return r.message
        toast(`Day reopened: ${date}`)
        return null
      }}
    />
  )
}
