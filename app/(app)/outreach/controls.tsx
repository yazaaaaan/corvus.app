'use client'
// Outreach tracker interactions: jump to a date, log an ID's numbers for a day,
// add/edit IDs and change their status. The database re-checks every rule.
// Tags: OUTREACH UX-CONFIRM
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { MARKETS, METRICS, NICHES, NOTE_TAGS, STATUS_META, fmtDay, type IdStatus, type MetricKey, type OutreachId, type OutreachLog, type Totals } from '@/lib/outreach/metrics'
import { useRefresh } from '@/lib/client/use-refresh'
import { showNavProgress } from '@/lib/client/nav'

export function DateJump({ base, date, today, params }: { base: string; date: string; today: string; params: Record<string, string> }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  // A hidden date input only opens its calendar from its own icon, so open it
  // ourselves. The input stays in place so the calendar anchors to the button.
  function pick() {
    const el = input.current
    if (!el) return
    try { el.showPicker() } catch { el.focus(); el.click() }
  }
  return (
    <span className="relative inline-flex">
      <button type="button" className="btn-secondary btn-sm" onClick={pick}>Pick date</button>
      <input
        ref={input}
        type="date"
        max={today}
        value={date}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0"
        onChange={(e) => /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value <= today
          && (showNavProgress(), router.push(`${base}?${new URLSearchParams({ ...params, date: e.target.value })}`))}
      />
    </span>
  )
}

const zero = (): Totals => ({ sent: 0, accepted: 0, messages: 0, replies: 0, positive: 0, followups: 0, comments: 0 })

/**
 * The day's logging list plus the log sheet. `order` is every row for the day
 * (so "Save & next" walks the whole list); `rows` is what the filter shows.
 */
export function LogBoard({ date, rows, order, logs, previous, names, openId, me, isAdmin }: {
  date: string
  rows: OutreachId[]
  order: OutreachId[]
  logs: Record<string, OutreachLog>
  previous: Record<string, OutreachLog>
  names: Record<string, string>
  openId?: string
  me: string
  isAdmin: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [current, setCurrent] = useState<OutreachId | null>(null)
  const [values, setValues] = useState<Totals>(zero)
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [savedNow, setSavedNow] = useState<Set<string>>(new Set())
  const [removedNow, setRemovedNow] = useState<Set<string>>(new Set())
  const [confirmRemove, setConfirmRemove] = useState(false)

  function open(i: OutreachId) {
    const l = removedNow.has(i.id) ? undefined : logs[i.id]
    setCurrent(i)
    setValues(l ? Object.fromEntries(METRICS.map((m) => [m.k, l[m.k]])) as Totals : zero())
    setNotes(l?.notes ?? '')
    setError(null)
    setConfirmRemove(false)
    ref.current?.showModal()
  }

  useEffect(() => {
    const i = openId ? order.find((x) => x.id === openId) : undefined
    if (i) open(i)
    // Open once for ?open=, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId])

  // Fresh logs from the server already reflect any removals.
  useEffect(() => setRemovedNow(new Set()), [logs])

  const set = (k: MetricKey, v: number) => setValues((x) => ({ ...x, [k]: Math.max(0, Math.min(1000, Math.floor(Number(v) || 0))) }))
  const invalid = values.positive > values.replies ? "Positive replies can't be more than replies received." : null

  function toggleTag(tag: string) {
    const parts = notes.split(/\s*·\s*/).filter(Boolean)
    setNotes((parts.includes(tag) ? parts.filter((p) => p !== tag) : [...parts, tag]).join(' · '))
  }

  async function save(next: boolean) {
    if (!current || busy || invalid) return
    setBusy(true)
    setError(null)
    const r = await api('/api/outreach/logs', 'POST', { outreach_id: current.id, date, ...values, notes: notes.trim() })
    setBusy(false)
    if (!r.ok) return setError(r.details?.[0]?.message ?? r.message)
    const done = new Set(savedNow).add(current.id)
    setSavedNow(done)
    setRemovedNow((x) => { const n = new Set(x); n.delete(current.id); return n })
    refresh()
    const start = order.findIndex((x) => x.id === current.id)
    const nextId = next ? [...order.slice(start + 1), ...order.slice(0, start)].find((x) => !logs[x.id] && !done.has(x.id)) : undefined
    toast(`Saved ${current.person}`)
    if (nextId) return open(nextId)
    ref.current?.close()
    if (next && order.every((x) => logs[x.id] || done.has(x.id))) toast(`All IDs logged for ${fmtDay(date).split(' ')[0]} 🎉`)
  }

  // Undo a log saved by mistake: tap twice, like the ID status buttons.
  async function remove() {
    if (!current || busy) return
    if (!confirmRemove) return setConfirmRemove(true)
    setBusy(true)
    setError(null)
    const r = await api(`/api/outreach/logs?${new URLSearchParams({ outreach_id: current.id, date })}`, 'DELETE')
    setBusy(false)
    if (!r.ok) return setError(r.message)
    setRemovedNow((x) => new Set(x).add(current.id))
    setSavedNow((x) => { const n = new Set(x); n.delete(current.id); return n })
    ref.current?.close()
    toast(`Removed ${current.person}'s log`)
    refresh()
  }

  const prev = current ? previous[current.id] : undefined
  const existing = current && !removedNow.has(current.id) ? logs[current.id] : undefined
  const canRemove = !!existing && (existing.logged_by === me || isAdmin)
  return (
    <>
      {!rows.length ? null : (
        <ul className="card divide-y divide-line p-0">
          {rows.map((i) => {
            const l = removedNow.has(i.id) ? undefined : logs[i.id]
            return (
              <li key={i.id}>
                <button type="button" onClick={() => open(i)} className="flex w-full items-center gap-3 p-3.5 text-left hover:bg-canvas sm:px-4">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{i.person}</span>
                    <span className="block truncate text-xs text-ink-soft">{i.market} · {i.niche} · target {i.daily_target}</span>
                  </span>
                  {l || savedNow.has(i.id)
                    ? <span className="flex shrink-0 items-center gap-2 text-xs text-ink-soft">{l && <span className="tabular-nums">{l.sent} sent · {l.accepted} acc</span>}<span className="status text-success">Logged</span></span>
                    : <span className="btn-primary btn-sm shrink-0">Log</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <dialog ref={ref} aria-labelledby={`${id}-t`} className="sheet">
        {current && (
          <form onSubmit={(e) => { e.preventDefault(); save(false) }} className="space-y-3 p-5">
            <div>
              <p className="text-xs font-medium text-brand">{fmtDay(date)}</p>
              <h2 id={`${id}-t`} className="h2">{current.person}</h2>
              <p className="muted">{current.market} · {current.niche} · target {current.daily_target}</p>
            </div>
            {prev && <p className="rounded-lg bg-canvas px-3 py-2 text-xs text-ink-soft">Last log ({fmtDay(prev.log_date)}): {prev.sent} sent · {prev.accepted} accepted · {prev.replies} replies</p>}
            <div className="divide-y divide-line">
              {METRICS.map((m) => (
                <div key={m.k} className="py-2">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor={`${id}-${m.k}`} className="text-sm font-medium">
                      {m.label}
                      {m.k === 'positive' && <span className="block text-xs font-normal text-ink-soft">Out of replies received</span>}
                    </label>
                    <div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-line">
                      <button type="button" className="size-10 text-lg text-ink-soft hover:bg-canvas" aria-label={`Less ${m.short}`} onClick={() => set(m.k, values[m.k] - 1)}>−</button>
                      <input
                        id={`${id}-${m.k}`}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={values[m.k]}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => set(m.k, Number(e.target.value.replace(/\D/g, '').slice(0, 4)))}
                        className={`h-10 w-14 border-x border-line bg-surface text-center font-mono text-base font-semibold tabular-nums focus:outline-none ${m.k === 'positive' && invalid ? 'text-danger' : ''}`}
                      />
                      <button type="button" className="size-10 text-lg text-ink-soft hover:bg-canvas" aria-label={`More ${m.short}`} onClick={() => set(m.k, values[m.k] + 1)}>+</button>
                    </div>
                  </div>
                  {m.k === 'sent' && current.daily_target > 0 && (
                    <div className="mt-1.5 flex justify-end gap-1.5">
                      <button type="button" className="btn-ghost btn-sm min-h-7 border border-line px-2.5" onClick={() => set('sent', values.sent + 5)}>+5</button>
                      <button type="button" className="btn-ghost btn-sm min-h-7 border border-line px-2.5" onClick={() => set('sent', values.sent + 10)}>+10</button>
                      <button type="button" className="btn-ghost btn-sm min-h-7 border border-line px-2.5" onClick={() => set('sent', current.daily_target)}>Hit target ({current.daily_target})</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {invalid && <p role="alert" className="field-error text-sm">{invalid}</p>}
            <div>
              <label htmlFor={`${id}-notes`} className="label">Notes <span className="font-normal text-ink-soft">(optional)</span></label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {NOTE_TAGS.map((t) => {
                  const on = notes.split(/\s*·\s*/).includes(t)
                  return (
                    <button key={t} type="button" aria-pressed={on} onClick={() => toggleTag(t)}
                      className={`min-h-8 rounded-full border px-3 text-[13px] font-medium ${on ? 'border-ink bg-ink text-surface' : 'border-line text-ink-soft hover:text-ink'}`}>{t}</button>
                  )
                })}
              </div>
              <textarea id={`${id}-notes`} rows={2} maxLength={500} className="input" placeholder="Anything unusual today?" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {existing && <p className="hint">Last saved by {names[existing.logged_by] ?? 'a teammate'} at {new Date(existing.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>}
            {error && <p role="alert" className="field-error text-sm">{error}</p>}
            {canRemove && (
              <button type="button" className="btn-secondary w-full justify-start text-danger" disabled={busy} onClick={remove}>
                {confirmRemove ? 'Tap again to remove this log' : 'Remove this log'}
              </button>
            )}
            <div className="sheet-actions">
              <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
              <button type="submit" className="btn-secondary" disabled={busy || !!invalid}>Save</button>
              <button type="button" className="btn-primary" disabled={busy || !!invalid} aria-busy={busy} onClick={() => save(true)}>{busy ? 'Saving…' : 'Save & next'}</button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}

/** ID list rows + the add/edit sheet. Non-admins see the details read-only. */
export function IdManager({ ids, isAdmin, showAdd }: { ids: OutreachId[]; isAdmin: boolean; showAdd: boolean }) {
  return (
    <IdSheetHost ids={ids} isAdmin={isAdmin}>
      {showAdd && isAdmin && (
        <div className="mb-3 flex justify-end">
          <OpenIdButton outreachId={null} className="btn-primary">+ Add ID</OpenIdButton>
        </div>
      )}
      {ids.length > 0 && (
        <ul className="card divide-y divide-line p-0">
          {ids.map((i) => (
            <li key={i.id}>
              <OpenIdButton outreachId={i.id} className="flex w-full items-center gap-3 p-3.5 text-left hover:bg-canvas sm:px-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{i.person}</span>
                  <span className="block truncate text-xs text-ink-soft">{i.market} · {i.niche} · target {i.daily_target}</span>
                </span>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${STATUS_META[i.status].tone}`}>
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{STATUS_META[i.status].label}
                </span>
              </OpenIdButton>
            </li>
          ))}
        </ul>
      )}
    </IdSheetHost>
  )
}

// Opens the ID sheet from anywhere inside an IdSheetHost (null = add a new ID).
const OpenIdSheet = createContext<(outreachId: string | null) => void>(() => {})

export function OpenIdButton({ outreachId, className, children }: { outreachId: string | null; className?: string; children: React.ReactNode }) {
  const open = useContext(OpenIdSheet)
  return <button type="button" className={className} onClick={() => open(outreachId)}>{children}</button>
}

/** The add/edit/details sheet for an ID, shared by the IDs list and the Analysis ranking. */
export function IdSheetHost({ ids, isAdmin, children }: { ids: OutreachId[]; isAdmin: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [current, setCurrent] = useState<OutreachId | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [confirm, setConfirm] = useState<IdStatus | null>(null)

  function open(outreachId: string | null) {
    setCurrent(outreachId ? ids.find((i) => i.id === outreachId) ?? null : null)
    setError(null)
    setConfirm(null)
    ref.current?.showModal()
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const f = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>
    setBusy(true)
    setError(null)
    const r = await api('/api/outreach/ids', 'POST', { ...f, id: current?.id ?? null, daily_target: Number(f.daily_target) })
    setBusy(false)
    if (!r.ok) return setError(r.details?.[0]?.message ?? r.message)
    ref.current?.close()
    toast(current ? `Saved ${f.person}` : `ID added: ${f.person}`)
    refresh()
  }

  async function setStatus(status: IdStatus) {
    if (!current || busy) return
    if (confirm !== status) return setConfirm(status)
    setBusy(true)
    const r = await api(`/api/outreach/ids/${current.id}/status`, 'POST', { status })
    setBusy(false)
    if (!r.ok) return setError(r.message)
    ref.current?.close()
    toast(`${current.person} is now ${STATUS_META[status].label.toLowerCase()}`)
    refresh()
  }

  const v = current ?? { person: '', profile_url: '', login_email: '', password_location: '', market: MARKETS[0] ?? '', niche: NICHES[0] ?? '', saved_search: '', daily_target: 15, notes: '' }
  const options = (list: string[], cur: string) => (cur && !list.includes(cur) ? [cur, ...list] : list)
  const dis = !isAdmin
  const statusButton = (s: IdStatus, label: string, cls: string) => (
    <button type="button" className={`btn-secondary w-full justify-start ${cls}`} disabled={busy} onClick={() => setStatus(s)}>
      {confirm === s ? 'Tap again to confirm' : label}
    </button>
  )

  return (
    <OpenIdSheet.Provider value={open}>
      {children}

      <dialog ref={ref} aria-labelledby={`${id}-t`} className="sheet">
        <form key={current?.id ?? 'new'} onSubmit={submit} className="space-y-4 p-5">
          <div>
            <p className="text-xs font-medium text-brand">{current ? 'LinkedIn ID' : 'New ID'}</p>
            <h2 id={`${id}-t`} className="h2">{current ? current.person : 'Add a LinkedIn ID'}</h2>
            {current && <p className="muted">{STATUS_META[current.status].label} since {fmtDay(current.status_since)}</p>}
          </div>
          <div>
            <label htmlFor={`${id}-person`} className="label">Whose LinkedIn profile{isAdmin && <span className="text-danger"> *</span>}</label>
            <input id={`${id}-person`} name="person" required maxLength={120} defaultValue={v.person} placeholder="e.g. Kinza" className="input" disabled={dis} />
          </div>
          <div>
            <label htmlFor={`${id}-url`} className="label">
              LinkedIn profile link
              {v.profile_url && <a href={v.profile_url} target="_blank" rel="noopener noreferrer nofollow" className="link ml-2 text-xs">Open ↗</a>}
            </label>
            <input id={`${id}-url`} name="profile_url" type="url" maxLength={2000} defaultValue={v.profile_url} placeholder="https://linkedin.com/in/…" className="input" disabled={dis} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-email`} className="label">Login email</label>
              <input id={`${id}-email`} name="login_email" maxLength={320} defaultValue={v.login_email} className="input" disabled={dis} />
            </div>
            <div>
              <label htmlFor={`${id}-pw`} className="label">Password kept in</label>
              <input id={`${id}-pw`} name="password_location" maxLength={200} defaultValue={v.password_location} placeholder="e.g. Bitwarden" className="input" disabled={dis} />
            </div>
          </div>
          {isAdmin && <p className="hint -mt-2">Never type the password here. Note which password manager has it.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-market`} className="label">Market</label>
              <select id={`${id}-market`} name="market" defaultValue={v.market} className="input" disabled={dis}>
                {options(MARKETS, v.market).map((o) => <option key={o}>{o}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-niche`} className="label">Niche</label>
              <select id={`${id}-niche`} name="niche" defaultValue={v.niche} className="input" disabled={dis}>
                {options(NICHES, v.niche).map((o) => <option key={o}>{o}</option>)}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-search`} className="label">Saved search name</label>
              <input id={`${id}-search`} name="saved_search" maxLength={200} defaultValue={v.saved_search} className="input" disabled={dis} />
            </div>
            <div>
              <label htmlFor={`${id}-target`} className="label">Daily request target</label>
              <input id={`${id}-target`} name="daily_target" type="number" min={0} max={1000} required defaultValue={v.daily_target} className="input" disabled={dis} />
            </div>
          </div>
          <div>
            <label htmlFor={`${id}-notes`} className="label">Notes</label>
            <textarea id={`${id}-notes`} name="notes" rows={2} maxLength={2000} defaultValue={v.notes} className="input" disabled={dis} />
          </div>
          {error && <p role="alert" className="field-error text-sm">{error}</p>}
          {isAdmin && current && (
            <div className="space-y-2 border-t border-line pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{current.status === 'active' ? 'Account problems' : `This ID is ${STATUS_META[current.status].label.toLowerCase()}`}</p>
              {current.status === 'active' ? (
                <>
                  {statusButton('restricted', 'LinkedIn restricted it: pause this ID', 'text-warn')}
                  {statusButton('logged_out', 'ID not logged in: pause until someone logs back in', 'text-warn')}
                  {statusButton('banned', 'Banned: mark it and replace', 'text-danger')}
                  {statusButton('retired', 'Person left: retire it', 'text-ink-soft')}
                </>
              ) : statusButton('active', 'Reactivate this ID', 'text-success')}
            </div>
          )}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>{isAdmin ? 'Cancel' : 'Close'}</button>
            {isAdmin && <button type="submit" className="btn-primary" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : current ? 'Save changes' : 'Add ID'}</button>}
          </div>
        </form>
      </dialog>
    </OpenIdSheet.Provider>
  )
}
