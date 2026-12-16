'use client'
// "Paste from Sales Navigator" and "Write all". The person copies a Sales
// Navigator page themselves (Ctrl+A, Ctrl+C); OPS never connects to LinkedIn.
// The copied HTML goes into a detached document (never shown, nothing in it
// runs) only to keep the profile links; the reading model then lists the people, the
// person ticks who to add; they land in To connect.  Tags: LEADS SEC-XSS UX-STATES
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { compactPaste, pageTextWithLinks, PASTE_MAX_CHARS, type PastedLead } from '@/lib/linkedin/paste'
import type { Niche } from '@/lib/linkedin/message'
import { countLinks, draftMany } from './controls'
import { useScout } from './store'

type Sender = { id: string; code: string; person: string }
type Found = PastedLead & { already: boolean }

// Prospects Scout has already started writing for in this browser tab, so
// switching tabs or a refresh never asks for the same draft twice.
const autoStarted = new Set<string>()

/**
 * Accepted / Follow up: Scout starts writing every missing draft on the page
 * as soon as the tab opens (five at a time), so the DMs are usually ready by
 * the time you reach them. Failed ones can be retried with one press.
 */
export function AutoWrite({ ids }: { ids: string[] }) {
  const store = useScout()
  const [, refresh] = useRefresh()
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const key = ids.join(',')

  async function run(todo: string[]) {
    if (todo.length === 0) return
    todo.forEach((id) => autoStarted.add(id))
    setFailed([])
    setRunning({ done: 0, total: todo.length })
    const written = new Set<string>()
    const r = await draftMany(todo, (done) => setRunning({ done, total: todo.length }), (lead) => { written.add(lead.id); store?.apply(lead) })
    setRunning(null)
    if (r.failed) {
      const missed = todo.filter((id) => !written.has(id))
      missed.forEach((id) => autoStarted.delete(id))
      setFailed(missed)
    }
    if (!store) refresh()
  }

  useEffect(() => {
    const todo = ids.filter((id) => !autoStarted.has(id))
    if (todo.length && !running) void run(todo)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- key stands for ids

  if (running) {
    return <p role="status" className="text-sm text-ink-soft"><span className="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-brand" aria-hidden />Scout is writing {Math.min(running.done + 1, running.total)} of {running.total} drafts…</p>
  }
  if (failed.length) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-danger">{failed.length} draft{failed.length === 1 ? '' : 's'} couldn’t be written (Gemini busy).</span>
        <button type="button" className="btn-secondary btn-sm" onClick={() => void run(failed)}>Try again</button>
      </p>
    )
  }
  return null
}

/** Scout writes every first DM still missing on the Accepted tab. */
export function WriteAll({ ids }: { ids: string[] }) {
  const store = useScout()
  const [progress, setProgress] = useState<number | null>(null)
  const [refreshing, refresh] = useRefresh()
  // Fixed when the run starts, so drafts landing mid-run don't shrink the count.
  const [total, setTotal] = useState(0)
  if (ids.length < 2 && progress === null) return null
  async function go() {
    setTotal(ids.length)
    setProgress(0)
    // Each draft shows up on its row as soon as Scout has written it.
    const r = await draftMany(ids, setProgress, store?.apply)
    setProgress(null)
    if (r.failed) toast(`${ids.length - r.failed} written, ${r.failed} failed: ${r.lastError}`, 'error')
    else toast(`Scout wrote ${ids.length} first DMs`)
    if (!store) refresh()
  }
  return (
    <button type="button" className="btn-primary btn-sm" disabled={progress !== null || refreshing} onClick={go}>
      {progress !== null ? `Writing ${Math.min(progress + 1, total)} of ${total}…` : refreshing ? 'Loading…' : `Write all ${ids.length} with Scout`}
    </button>
  )
}

export function PasteDialog({ senders, canRead, niches, defaultNiche, defaultSender }: { senders: Sender[]; canRead: boolean; niches: Niche[]; defaultNiche: string | null; defaultSender: string | null }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const [text, setText] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [sender, setSender] = useState(defaultSender ?? '')
  const [niche, setNiche] = useState(defaultNiche ?? '')
  const [phase, setPhase] = useState<'idle' | 'reading' | 'adding'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, refresh] = useRefresh()
  const busy = phase !== 'idle' || refreshing
  const links = countLinks(text)
  const fresh = (xs: Found[]) => new Set(xs.filter((l) => !l.already).map((l) => l.profile_url))

  function reset() { setSender(defaultSender ?? ''); setNiche(defaultNiche ?? ''); setText(''); setFound(null); setPicked(new Set()); setError(null); setPhase('idle') }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const html = e.clipboardData.getData('text/html')
    if (!html) return // plain text pastes as it is (but has no links)
    e.preventDefault()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    setText(pageTextWithLinks(doc.body))
    setFound(null)
    setError(null)
  }

  async function read() {
    setError(null)
    setPhase('reading')
    const res = await api<{ leads: Found[] }>('/api/leads/linkedin/paste/read', 'POST', { text: compactPaste(text) }, { timeoutMs: 120_000 })
    setPhase('idle')
    if (!res.ok) return setError(res.message)
    setFound(res.data.leads)
    setPicked(fresh(res.data.leads))
  }

  async function add() {
    if (!found) return
    const leads = found.filter((l) => picked.has(l.profile_url)).map((l) => ({ name: l.name, profile_url: l.profile_url, title: l.title, company: l.company, signal: l.signal }))
    setError(null)
    setPhase('adding')
    const res = await api<{ added: string[]; duplicates: number; failed: number }>('/api/leads/linkedin/paste/add', 'POST', { outreach_id: sender || null, niche_id: niche || null, leads })
    if (!res.ok) { setPhase('idle'); return setError(res.message) }
    const { added, duplicates, failed } = res.data
    const note = `Added ${added.length} to To connect${duplicates ? `, ${duplicates} already on the list` : ''}${failed ? `, ${failed} couldn’t be added` : ''}. Send them connection requests next.`
    setPhase('idle')
    toast(note, failed ? 'error' : 'success')
    ref.current?.close()
    reset()
    refresh()
  }

  return (
    <>
      <button type="button" className="btn-secondary" disabled={!canRead} title={canRead ? undefined : 'The reading model isn’t connected yet'}
        onClick={() => { reset(); ref.current?.showModal() }}>Paste from Sales Navigator</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(48rem,calc(100vw-2rem))]" onCancel={(e) => { if (busy) e.preventDefault() }}>
        <div className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">Paste from Sales Navigator</h2>
          {!found && (
            <>
              <ol className="muted list-decimal space-y-1 pl-5">
                <li>In Sales Navigator, open a search or lead list and scroll to the bottom so all 25 people load.</li>
                <li>Press Ctrl+A, then Ctrl+C.</li>
                <li>Click in the box below and press Ctrl+V.</li>
              </ol>
              <label htmlFor={`${fid}-t`} className="sr-only">Copied page</label>
              <textarea id={`${fid}-t`} className="input min-h-40 font-mono text-xs" value={text} onPaste={onPaste} onChange={(e) => setText(e.target.value)}
                maxLength={PASTE_MAX_CHARS} placeholder="Paste the Sales Navigator page here" disabled={busy} />
              {text.length > 0 && (
                <p className={`hint ${links === 0 ? 'font-medium text-warn' : ''}`} aria-live="polite">
                  {links > 0 ? `${links} profile links in the paste.` : 'No profile links came through. Copy straight from the Sales Navigator page in Chrome or Edge, then paste again.'}
                  {text.length >= PASTE_MAX_CHARS ? ' The paste is very long; copy one page at a time.' : ''}
                </p>
              )}
            </>
          )}

          {found && (
            <>
              <p className="muted">{found.length} people found. Untick anyone you don’t want, pick which ID sends the requests, then add them.</p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor={`${fid}-ni`} className="label">Niche</label>
                  <select id={`${fid}-ni`} className="input" value={niche} onChange={(e) => setNiche(e.target.value)} disabled={busy}>
                    <option value="">— no niche —</option>
                    {niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${fid}-o`} className="label">Sending from</label>
                  <select id={`${fid}-o`} className="input" value={sender} onChange={(e) => setSender(e.target.value)} disabled={busy}>
                    <option value="">— not set —</option>
                    {senders.map((s) => <option key={s.id} value={s.id}>{s.person}</option>)}
                  </select>
                </div>
                <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setPicked(picked.size ? new Set() : fresh(found))}>
                  {picked.size ? 'Untick all' : 'Tick all'}
                </button>
              </div>
              <ul className="max-h-[45dvh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {found.map((l) => (
                  <li key={l.profile_url}>
                    <label className={`flex gap-3 px-3 py-2 text-sm ${l.already ? 'opacity-60' : 'cursor-pointer'}`}>
                      <input type="checkbox" className="mt-1" disabled={l.already || busy} checked={picked.has(l.profile_url)}
                        onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(l.profile_url); else n.delete(l.profile_url); setPicked(n) }} />
                      <span className="min-w-0">
                        <span className="block font-medium break-words">{l.name}{l.already && <span className="font-normal text-ink-soft"> · already in Scout</span>}</span>
                        <span className="block text-ink-soft break-words">{[l.title, l.company].filter(Boolean).join(' · ') || '—'}</span>
                        {l.signal && <span className="block text-xs break-words">Signal: {l.signal}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => (found ? setFound(null) : ref.current?.close())}>{found ? 'Back' : 'Cancel'}</button>
            {!found
              ? <button type="button" className="btn-primary" disabled={busy || text.length < 200} onClick={read}>{phase === 'reading' ? 'Reading the page…' : 'Find people'}</button>
              : (
                <button type="button" className="btn-primary" disabled={busy || picked.size === 0} onClick={add}>
                  {phase === 'adding' ? 'Adding…' : `Add ${picked.size} ${picked.size === 1 ? 'person' : 'people'}`}
                </button>
              )}
          </div>
        </div>
      </dialog>
    </>
  )
}
