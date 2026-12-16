'use client'
// Scout buttons and forms (DM flow). Every change goes through the API; the
// database re-checks the role and the step. Sending happens by hand: "Copy and
// open LinkedIn" copies the DM and opens their profile in a new tab.
// Tags: LEADS UX-CONFIRM UX-STATES
import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { showNavProgress } from '@/lib/client/nav'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { ActionDialog } from '@/components/ui/action-dialog'
import { IconChevronDown, IconTrash } from '@/components/ui/icons'
import { MAX_DM_CHARS, profileLink, SIGNAL_SUGGESTIONS, type LinkedinLead, type Niche, type ThreadMessage } from '@/lib/linkedin/message'
import { isLeadRow, useScout } from './store'

type Sender = { id: string; code: string; person: string }

// When the API sends back the prospect's row (every single-person action
// does), that row goes straight on screen; otherwise the page reloads and the
// button stays busy until the refreshed page shows.
function useAction() {
  const store = useScout()
  const [working, setWorking] = useState<string | null>(null)
  const [last, setLast] = useState<string | null>(null)
  const [refreshing, refresh] = useRefresh()
  const pending = working ?? (refreshing ? last : null)
  async function run(key: string, path: string, method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, unknown> = {}, done?: string, timeoutMs?: number,
    onOk?: (data: unknown, step: (key: string) => void) => Promise<void>, local?: (lead: LinkedinLead) => void) {
    if (pending) return 'busy'
    setWorking(key)
    setLast(key)
    const res = await api(path, method, body, { timeoutMs })
    if (!res.ok) { setWorking(null); toast(res.message, 'error'); return res.message }
    const shown = store !== null && isLeadRow(res.data)
    if (shown) { store.apply(res.data as LinkedinLead); local?.(res.data as LinkedinLead) }
    // Follow-up work (e.g. Scout writing the note) keeps the button busy.
    if (onOk) await onOk(res.data, (k) => { setWorking(k); setLast(k) })
    setWorking(null)
    if (done) toast(done)
    if (!shown) refresh()
    return null
  }
  return { pending, busy: pending !== null, run }
}

const DRAFT_TIMEOUT = 90_000
export const countLinks = (s: string) => (s.match(/\[link: /g) ?? []).length

/** Have Scout write DMs, five at a time. `onLead` gets each prospect with their new draft. */
export async function draftMany(ids: string[], onProgress: (done: number) => void, onLead?: (lead: LinkedinLead) => void) {
  let next = 0
  let done = 0
  let failed = 0
  let lastError = ''
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]
      const res = await api(`/api/leads/linkedin/${id}/draft`, 'POST', {}, { timeoutMs: DRAFT_TIMEOUT })
      if (!res.ok) { failed += 1; lastError = res.message }
      else if (onLead && isLeadRow(res.data)) onLead(res.data)
      onProgress(++done)
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()])
  return { failed, lastError }
}

/** Add a prospect, or (with `lead`) edit their details. */
export function ProspectDialog({ lead, senders, niches, defaultNiche, defaultSender, trigger, triggerClass = 'btn-primary' }: { lead?: LinkedinLead; senders: Sender[]; niches: Niche[]; defaultNiche?: string | null; defaultSender?: string | null; trigger: string; triggerClass?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const { busy, run } = useAction()
  const [error, setError] = useState<string | null>(null)
  const sentAlready = lead ? lead.status !== 'new' && lead.status !== 'skipped' : false

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const v = (k: string) => String(f.get(k) ?? '')
    setError(null)
    const err = await run('save', '/api/leads/linkedin', 'POST', {
      id: lead?.id ?? null, name: v('name'), profile_url: v('profile_url'), company: v('company'), headline: v('headline'),
      about: v('about'), recent_posts: v('recent_posts'), buying_signal: v('buying_signal'), outreach_id: v('outreach_id') || null, notes: v('notes'), niche_id: v('niche_id') || null,
    }, lead ? 'Saved' : 'Prospect added — send them a connection request')
    if (err) setError(err)
    else { ref.current?.close(); if (!lead) form.reset() }
  }

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setError(null); ref.current?.showModal() }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(44rem,calc(100vw-2rem))]">
        <form onSubmit={submit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">{lead ? 'Edit prospect' : 'Add a LinkedIn prospect'}</h2>
          {!lead && <p className="muted">Copy these from their LinkedIn profile. The more real detail (About, recent posts), the more personal Scout’s first DM.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${fid}-n`} className="label">Name</label>
              <input id={`${fid}-n`} name="name" className="input" required maxLength={120} defaultValue={lead?.name} autoComplete="off" />
            </div>
            <div>
              <label htmlFor={`${fid}-u`} className="label">LinkedIn profile link</label>
              <input id={`${fid}-u`} name="profile_url" className="input" required maxLength={500} defaultValue={lead?.profile_url}
                placeholder="https://www.linkedin.com/in/…" inputMode="url" autoComplete="off" />
            </div>
            <div>
              <label htmlFor={`${fid}-c`} className="label">Company</label>
              <input id={`${fid}-c`} name="company" className="input" maxLength={200} defaultValue={lead?.company} autoComplete="off" />
            </div>
<div>
              <label htmlFor={`${fid}-ni`} className="label">Niche</label>
              <select id={`${fid}-ni`} name="niche_id" className="input" defaultValue={lead ? lead.niche_id ?? '' : defaultNiche ?? ''}>
                <option value="">— no niche —</option>
                {niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${fid}-o`} className="label">Sending from</label>
              <select id={`${fid}-o`} name="outreach_id" className="input" defaultValue={lead ? lead.outreach_id ?? '' : defaultSender ?? ''} disabled={sentAlready}>
                <option value="">— not set —</option>
                {senders.map((s) => <option key={s.id} value={s.id}>{s.person}</option>)}
              </select>
              {sentAlready && <input type="hidden" name="outreach_id" value={lead?.outreach_id ?? ''} />}
              <p className="hint">Requests, accepts, DMs and replies are added to this ID’s numbers in Outreach.</p>
            </div>
          </div>
          <div>
            <label htmlFor={`${fid}-h2`} className="label">Headline</label>
            <input id={`${fid}-h2`} name="headline" className="input" maxLength={300} defaultValue={lead?.headline} autoComplete="off" />
          </div>
          <div>
            <label htmlFor={`${fid}-s`} className="label">Buying signal — why now?</label>
            <input id={`${fid}-s`} name="buying_signal" className="input" required maxLength={300} defaultValue={lead?.buying_signal}
              list={`${fid}-sl`} placeholder="e.g. Posted about struggling to post consistently" autoComplete="off" />
            <datalist id={`${fid}-sl`}>{SIGNAL_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
          <div>
            <label htmlFor={`${fid}-a`} className="label">About (paste from their profile)</label>
            <textarea id={`${fid}-a`} name="about" className="input min-h-24" maxLength={3000} defaultValue={lead?.about} />
          </div>
          <div>
            <label htmlFor={`${fid}-p`} className="label">Recent posts (paste 1–3)</label>
            <textarea id={`${fid}-p`} name="recent_posts" className="input min-h-28" maxLength={6000} defaultValue={lead?.recent_posts} />
          </div>
          <div>
            <label htmlFor={`${fid}-x`} className="label">Notes (only for you)</label>
            <input id={`${fid}-x`} name="notes" className="input" maxLength={1000} defaultValue={lead?.notes} autoComplete="off" />
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : lead ? 'Save' : 'Add prospect'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** The next DM: edit it, copy it into LinkedIn, then record it as sent. */
export function DmBox({ id, draft, profileUrl, direct, label, sent }: {
  id: string; draft: string; profileUrl: string; direct: boolean; label: string
  /** How the database files this DM, so it can join the conversation on screen right away. */
  sent?: Pick<ThreadMessage, 'kind' | 'attempt'>
}) {
  const store = useScout()
  const { pending, busy, run } = useAction()
  const [text, setText] = useState(draft)
  const [copied, setCopied] = useState(false)
  const fid = useId()
  const changed = text.trim() !== draft.trim()
  function copy() {
    setCopied(true)
    navigator.clipboard?.writeText(text).then(
      () => toast(direct ? 'Copied. On their profile press Message, paste and send — then press “Sent” here.' : 'Copied. Click the right person in the search, press Message, paste and send — then press “Sent” here.'),
      () => toast('Couldn’t copy automatically. Select the message and copy it by hand.', 'error'),
    )
  }
  return (
    <div className="space-y-2">
      <label htmlFor={`${fid}-m`} className="label">{label}</label>
      <textarea id={`${fid}-m`} className="input min-h-32 text-sm" value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_DM_CHARS * 2} disabled={busy} />
      <p className={`hint ${text.length > MAX_DM_CHARS ? 'font-medium text-danger' : ''}`}>{text.length} characters{text.length > MAX_DM_CHARS ? ' — too long; shorten it' : ''}</p>
      <div className="flex flex-wrap gap-2">
        <a href={profileUrl} target="_blank" rel="noopener noreferrer" className={copied ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'} onClick={copy}>{direct ? 'Copy and open LinkedIn ↗' : 'Copy and find on LinkedIn ↗'}</a>
        <button type="button" className={copied ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} disabled={busy || !text.trim() || text.length > MAX_DM_CHARS}
          onClick={() => void run('send', `/api/leads/linkedin/${id}/send`, 'POST', { body: text }, 'Recorded as sent', undefined, undefined,
            sent && store ? () => store.addMessage({ lead_id: id, direction: 'out', body: text.trim(), created_at: new Date().toISOString(), ...sent }) : undefined)}>
          {pending === 'send' ? 'Saving…' : 'Sent'}
        </button>
        {changed && (
          <button type="button" className="btn-ghost btn-sm" disabled={busy || !text.trim() || text.length > MAX_DM_CHARS}
            onClick={() => void run('save', `/api/leads/linkedin/${id}/draft`, 'PATCH', { draft: text }, 'Draft saved')}>
            {pending === 'save' ? 'Saving…' : 'Save edit'}
          </button>
        )}
      </div>
    </div>
  )
}

type ActionLead = Pick<LinkedinLead, 'id' | 'status' | 'draft' | 'profile_url' | 'public_url' | 'name' | 'company'>

export function LeadActions({ lead, isAdmin, aiReady, followupDue = false }: { lead: ActionLead; isAdmin: boolean; aiReady: boolean; followupDue?: boolean }) {
  const store = useScout()
  const { pending, busy, run } = useAction()
  const base = `/api/leads/linkedin/${lead.id}`
  const link = profileLink(lead)
  const step = (s: string, done: string) => run(s, `${base}/step`, 'POST', { step: s }, done)
  const write = () => run('write', `${base}/draft`, 'POST', {}, 'Scout wrote the message — check it, then copy and send', 90_000)
  const s = lead.status
  const b = (key: string, label: string, busyLabel: string, onClick: () => unknown, cls = 'btn-secondary btn-sm') => (
    <button key={key} type="button" className={cls} disabled={busy} onClick={() => void onClick()}>{pending === key ? busyLabel : label}</button>
  )

  return (
    <div className="flex flex-wrap items-center gap-2">
      {s === 'new' && (
        <>
          <a href={link.href} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm"
            title={link.direct ? undefined : 'Searches LinkedIn for their name and company in the account you’re logged into'}>
            {link.direct ? 'Open LinkedIn ↗' : 'Find on LinkedIn ↗'}
          </a>
          {b('request', 'Request sent', 'Saving…', () => step('request', 'Marked requested'), 'btn-primary btn-sm')}
        </>
      )}
      {s === 'requested' && (
        <>
          {b('accept', 'Accepted', 'Saving…', async () => {
            const err = await run('accept', `${base}/step`, 'POST', { step: 'accept' }, aiReady ? 'Accepted — Scout wrote the first DM' : 'Marked accepted', undefined,
              aiReady ? async (_d, next) => {
                next('write')
                const r = await draftMany([lead.id], () => {}, store?.apply)
                if (r.failed) toast(`Accepted, but Scout couldn’t write the DM: ${r.lastError}`, 'error')
              } : undefined)
            return err
          }, 'btn-primary btn-sm')}
          {b('unrequest', 'Undo request', 'Undoing…', () => step('unrequest', 'Moved back to To connect'), 'btn-ghost btn-sm')}
        </>
      )}
      {pending === 'write' && <span className="muted" aria-live="polite">Scout is writing…</span>}
      {(s === 'accepted' || s === 'replied' || s === 'interested' || followupDue) && aiReady &&
        b('write', lead.draft ? 'Rewrite with Scout' : 'Write with Scout', 'Scout is writing…', write, lead.draft ? 'btn-ghost btn-sm' : 'btn-primary btn-sm')}
      {s === 'accepted' && b('unaccept', 'Undo accepted', 'Undoing…', () => step('unaccept', 'Moved back to Requested'), 'btn-ghost btn-sm')}
      {(s === 'messaged' || s === 'no_reply') && b('unsend', 'Undo last DM', 'Undoing…', () => run('unsend', `${base}/send`, 'DELETE', {}, 'Last message taken back', undefined, undefined, () => store?.dropLastMessage(lead.id)), 'btn-ghost btn-sm')}
      {s === 'replied' && b('interested', 'Mark interested', 'Saving…', () => step('interested', 'Marked interested'), 'btn-ghost btn-sm')}
      {s === 'interested' && b('not_interested', 'Not interested after all', 'Saving…', () => step('not_interested', 'No longer marked interested'), 'btn-ghost btn-sm')}
      {(s === 'new' || s === 'requested' || s === 'accepted') && b('skip', 'Skip', 'Skipping…', () => step('skip', 'Skipped'), 'btn-ghost btn-sm')}
      {s === 'skipped' && b('restore', 'Restore', 'Restoring…', () => step('restore', 'Restored'))}
      {isAdmin && (
        <ActionDialog trigger={<IconTrash className="size-4" />} triggerLabel={`Delete ${lead.name}`} triggerClass="icon-btn text-danger hover:text-danger" title={`Delete ${lead.name}?`}
          description="Removes them and their conversation from Scout. Numbers already added to Outreach stay as they are."
          confirmLabel="Delete" confirmClass="btn-danger" refresh={!store}
          onConfirm={async () => { const r = await api(base, 'DELETE'); if (r.ok) store?.remove(lead.id); return r.ok ? null : r.message }} />
      )}
    </div>
  )
}

const PANEL_PAGE = 25
const MAX_PICK = 100

type Person = { id: string; name: string; sender?: string | null }

/** The people in a bulk panel, in pages of 25, with ticks that carry across pages. */
function PagedTicks({ people, picked, setPicked, busy, startPage, tag }: {
  people: Person[]; picked: Set<string>; setPicked: (s: Set<string>) => void; busy: boolean; startPage: number; tag?: (p: Person) => string
}) {
  const pages = Math.max(1, Math.ceil(people.length / PANEL_PAGE))
  const [page, setPage] = useState(Math.min(Math.max(1, startPage), pages))
  const rows = people.slice((page - 1) * PANEL_PAGE, page * PANEL_PAGE)
  const pageAll = rows.length > 0 && rows.every((p) => picked.has(p.id))
  const toggle = (id: string, on: boolean) => { const n = new Set(picked); if (on) n.add(id); else n.delete(id); setPicked(n) }
  function tickPage() {
    const n = new Set(picked)
    if (pageAll) rows.forEach((p) => n.delete(p.id))
    else for (const p of rows) { if (n.size >= MAX_PICK) break; n.add(p.id) }
    setPicked(n)
  }
  return (
    <div className="space-y-2">
      {pages > 1 && (
        <nav aria-label="Panel pages" className="flex flex-wrap items-center gap-1 text-sm">
          {Array.from({ length: pages }, (_, i) => i + 1).map((n) => {
            const ticked = people.slice((n - 1) * PANEL_PAGE, n * PANEL_PAGE).filter((p) => picked.has(p.id)).length
            return (
              <button key={n} type="button" disabled={busy} onClick={() => setPage(n)} aria-current={n === page ? 'page' : undefined}
                className={`rounded-md px-2 py-1 tabular-nums ${n === page ? 'bg-brand text-white' : 'text-ink-soft hover:bg-canvas hover:text-ink'}`}>
                Page {n}{ticked ? ` · ${ticked}✓` : ''}
              </button>
            )
          })}
        </nav>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className="btn-ghost btn-sm" disabled={busy || (!pageAll && picked.size >= MAX_PICK)} onClick={tickPage}>
          {pageAll ? 'Untick this page' : `Tick this page (${rows.length})`}
        </button>
        <span className="text-ink-soft">{picked.size} ticked{picked.size >= MAX_PICK ? ` (max ${MAX_PICK})` : ''}</span>
        {picked.size > 0 && <button type="button" className="link text-sm" disabled={busy} onClick={() => setPicked(new Set())}>Clear</button>}
      </div>
      <ul className="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
        {rows.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={picked.has(p.id)} disabled={busy || (!picked.has(p.id) && picked.size >= MAX_PICK)}
                onChange={(e) => toggle(p.id, e.target.checked)} />
              <span className="truncate">{p.name}</span>
              {tag && <span className="shrink-0 text-xs text-ink-soft">{tag(p)}</span>}
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Tick people on this tab (any page) and move them all at once (request sent / accepted). */
export function BulkStep({ people, step, label, aiReady, startPage = 1 }: { people: Person[]; step: 'request' | 'accept'; label: string; aiReady: boolean; startPage?: number }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [phase, setPhase] = useState<'idle' | 'saving' | 'writing'>('idle')
  const [written, setWritten] = useState(0)
  const [toWrite, setToWrite] = useState(0)
  const [refreshing, refresh] = useRefresh()
  const busy = phase !== 'idle' || refreshing
  if (people.length < 2) return null

  async function go() {
    setPhase('saving')
    const res = await api<{ moved: string[]; failed: number }>('/api/leads/linkedin/steps', 'POST', { step, ids: [...picked].slice(0, MAX_PICK) }, { timeoutMs: 60_000 })
    if (!res.ok) { setPhase('idle'); return toast(res.message, 'error') }
    let note = `${res.data.moved.length} marked ${step === 'request' ? 'requested' : 'accepted'}${res.data.failed ? `, ${res.data.failed} couldn’t be` : ''}.`
    if (step === 'accept' && aiReady && res.data.moved.length) {
      setPhase('writing'); setToWrite(res.data.moved.length); setWritten(0)
      const r = await draftMany(res.data.moved, setWritten)
      note += r.failed ? ` Scout wrote ${res.data.moved.length - r.failed} first DMs; ${r.failed} still need one (${r.lastError}).` : ' Scout wrote their first DMs — they’re under Accepted.'
    }
    setPhase('idle')
    setPicked(new Set())
    toast(note, res.data.failed ? 'error' : 'success')
    refresh()
  }

  return (
    <details className="group open:basis-full">
      <summary className="btn-secondary btn-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {label} <IconChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="card mt-2 space-y-2">
        <PagedTicks people={people} picked={picked} setPicked={setPicked} busy={busy} startPage={startPage} />
        <button type="button" className="btn-primary btn-sm" disabled={busy || picked.size === 0} onClick={go}>
          {phase === 'saving' ? 'Saving…' : phase === 'writing' ? `Writing ${Math.min(written + 1, toWrite)} of ${toWrite}…`
            : `Mark ${picked.size || ''} ${step === 'request' ? 'requested' : 'accepted'}`.replace('  ', ' ')}
        </button>
      </div>
    </details>
  )
}

/** Add a niche (admins and reviewers). Opens it right away. */
export function AddNiche() {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const router = useRouter()
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    setError(null)
    setWorking(true)
    const res = await api<{ id: string; name: string }>('/api/leads/linkedin/niches', 'POST', { name: String(new FormData(form).get('name') ?? '') })
    setWorking(false)
    if (!res.ok) return setError(res.message)
    toast(`Niche “${res.data.name}” added`)
    ref.current?.close()
    form.reset()
    showNavProgress()
    router.push(`/leads/linkedin?niche=${res.data.id}`)
  }
  return (
    <>
      <button type="button" className="rounded-lg border border-dashed border-line px-3 py-1.5 text-sm font-medium text-ink-soft hover:text-ink"
        onClick={() => { setError(null); ref.current?.showModal() }}>+ Add niche</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet">
        <form onSubmit={save} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">Add a niche</h2>
          <div>
            <label htmlFor={`${fid}-n`} className="label">Name</label>
            <input id={`${fid}-n`} name="name" className="input" required maxLength={40} placeholder="e.g. AI, Fintech, SaaS" autoComplete="off" />
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={working}>{working ? 'Adding…' : 'Add niche'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** Admins: rename or delete the niche being viewed. */
export function NicheAdmin({ niche }: { niche: Niche }) {
  const router = useRouter()
  return (
    <div className="flex flex-wrap gap-1">
      <ActionDialog trigger="Rename" triggerClass="btn-ghost btn-sm" title={`Rename “${niche.name}”`} confirmLabel="Rename"
        fields={[{ name: 'name', label: 'New name', required: true, defaultValue: niche.name }]}
        onConfirm={async (v) => { const r = await api(`/api/leads/linkedin/niches/${niche.id}`, 'PATCH', { name: v.name ?? '' }); return r.ok ? null : r.message }} />
      <ActionDialog trigger={<IconTrash className="size-4" />} triggerLabel={`Delete the ${niche.name} niche`} triggerClass="icon-btn text-danger hover:text-danger" title={`Delete the “${niche.name}” niche?`}
        description="Its prospects stay in Scout, just without a niche." confirmLabel="Delete" confirmClass="btn-danger" refresh={false}
        onConfirm={async () => {
          const r = await api(`/api/leads/linkedin/niches/${niche.id}`, 'DELETE')
          if (!r.ok) return r.message
          showNavProgress()
          router.push('/leads/linkedin')
          return null
        }} />
    </div>
  )
}

const SENDER_KEY = 'ops.scout.sender'

/**
 * Each browser (e.g. the Chrome profile logged into Ajit's LinkedIn) remembers
 * the sending ID it last picked, and Scout opens on it next time.
 */
export function RememberSender({ current, valid }: { current: string | null; valid: string[] }) {
  useEffect(() => {
    try {
      if (current && valid.includes(current)) {
        localStorage.setItem(SENDER_KEY, current)
        return
      }
      const saved = localStorage.getItem(SENDER_KEY)
      if (!current && saved && saved !== 'all' && valid.includes(saved)) {
        const u = new URL(window.location.href)
        u.searchParams.set('sender', saved)
        // The board filters in the browser, so only the URL needs to change.
        window.history.replaceState(null, '', `${u.pathname}${u.search}`)
      }
    } catch { /* storage blocked: just show all IDs */ }
  }, [current, valid.join(",")]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** Tick people (any page) who haven't been sent a request yet and move them to a sending ID. */
export function BulkMove({ people, senders, startPage = 1 }: { people: Person[]; senders: Sender[]; startPage?: number }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [to, setTo] = useState(senders[0]?.id ?? '')
  const [working, setWorking] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const fid = useId()
  const nameOf = new Map(senders.map((s) => [s.id, s.person]))
  if (!people.length || !senders.length) return null

  async function go() {
    setWorking(true)
    const res = await api<{ moved: number; failed: number; reason: string }>('/api/leads/linkedin/move', 'POST', { outreach_id: to || null, ids: [...picked] }, { timeoutMs: 60_000 })
    setWorking(false)
    if (!res.ok) return toast(res.message, 'error')
    const name = to ? nameOf.get(to) ?? 'that ID' : 'No ID'
    toast(`${res.data.moved} moved to ${name}${res.data.failed ? `; ${res.data.failed} couldn’t be (${res.data.reason})` : ''}`, res.data.failed ? 'error' : 'success')
    setPicked(new Set())
    refresh()
  }

  return (
    <details className="group open:basis-full">
      <summary className="btn-secondary btn-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        Move to a sending ID <IconChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="card mt-2 space-y-2">
        <div>
          <label htmlFor={`${fid}-to`} className="label">Move to</label>
          <select id={`${fid}-to`} className="input sm:w-auto" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy}>
            {senders.map((s) => <option key={s.id} value={s.id}>{s.person}</option>)}
            <option value="">— No ID —</option>
          </select>
        </div>
        <PagedTicks people={people} picked={picked} setPicked={setPicked} busy={busy} startPage={startPage}
          tag={(p) => (p.sender ? nameOf.get(p.sender) ?? '' : 'No ID')} />
        <button type="button" className="btn-primary btn-sm" disabled={busy || picked.size === 0} onClick={go}>
          {working ? 'Moving…' : refreshing ? 'Loading…' : `Move ${picked.size || ''} to ${to ? nameOf.get(to) ?? '' : 'No ID'}`.replace('  ', ' ')}
        </button>
      </div>
    </details>
  )
}

/** After the break: tick people and give them a second try from a different sending ID. */
export function BulkRetry({ people, senders, startPage = 1 }: { people: (Person & { tried: string[] })[]; senders: Sender[]; startPage?: number }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [to, setTo] = useState(senders[0]?.id ?? '')
  const [working, setWorking] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const fid = useId()
  const nameOf = new Map(senders.map((s) => [s.id, s.person]))
  if (!people.length || !senders.length) return null
  // Ticked people this ID already tried (the database refuses them too).
  const clash = people.filter((p) => picked.has(p.id) && p.tried.includes(to)).length

  async function go() {
    setWorking(true)
    const res = await api<{ moved: number; failed: number; reason: string }>('/api/leads/linkedin/retry', 'POST', { outreach_id: to, ids: [...picked] }, { timeoutMs: 60_000 })
    setWorking(false)
    if (!res.ok) return toast(res.message, 'error')
    toast(`${res.data.moved} back in To connect for ${nameOf.get(to) ?? 'that ID'}${res.data.failed ? `; ${res.data.failed} couldn’t be (${res.data.reason})` : ''}`, res.data.failed ? 'error' : 'success')
    setPicked(new Set())
    refresh()
  }

  return (
    <details className="group open:basis-full" open>
      <summary className="btn-secondary btn-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        Second try from another ID <IconChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="card mt-2 space-y-2">
        <div>
          <label htmlFor={`${fid}-to`} className="label">New sending ID</label>
          <select id={`${fid}-to`} className="input sm:w-auto" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy}>
            {senders.map((s) => <option key={s.id} value={s.id}>{s.person}</option>)}
          </select>
          {clash > 0 && <p className="hint font-medium text-warn">{clash} ticked {clash === 1 ? 'person was' : 'people were'} already tried by {nameOf.get(to)}; pick another ID for them.</p>}
        </div>
        <PagedTicks people={people} picked={picked} setPicked={setPicked} busy={busy} startPage={startPage}
          tag={(p) => `tried by ${p.sender ? nameOf.get(p.sender) ?? '?' : 'no ID'}`} />
        <button type="button" className="btn-primary btn-sm" disabled={busy || picked.size === 0 || !to} onClick={go}>
          {working ? 'Saving…' : refreshing ? 'Loading…' : `Second try for ${picked.size || ''} from ${nameOf.get(to) ?? ''}`.replace('  ', ' ')}
        </button>
      </div>
    </details>
  )
}
