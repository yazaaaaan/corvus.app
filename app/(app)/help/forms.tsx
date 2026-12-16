'use client'
// Tags: team help
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { Notice } from '@/components/ui/states'
import { IconCheck, IconCheckDouble, IconMore, IconPencil, IconSend, IconTag, IconTrash, IconUndo } from '@/components/ui/icons'
import { Linkify } from '@/components/ui/linkify'
import { useRouter } from 'next/navigation'
import { useRefresh } from '@/lib/client/use-refresh'

/** Opens (and scrolls to) the request a notification linked to: /help#h-<id>. */
export function OpenFromHash() {
  useEffect(() => {
    const open = () => {
      const el = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null
      if (el instanceof HTMLDetailsElement) { el.open = true; el.scrollIntoView({ block: 'start' }) }
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])
  return null
}

export function AskHelpForm({ people, task }: { people: { id: string; name: string }[]; task?: { id: string; title: string } }) {
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  if (people.length === 0) return <p className="muted">There’s no one else on the team yet.</p>
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        const form = e.currentTarget
        const fd = new FormData(form)
        setBusy(true)
        setMsg(null)
        const r = await api('/api/help', 'POST', {
          helper_id: fd.get('helper_id'),
          message: fd.get('message'),
          task_id: task?.id ?? null,
          about: String(fd.get('about') ?? ''),
        })
        setBusy(false)
        if (!r.ok) return setMsg({ tone: 'error', text: r.details?.[0]?.message ?? r.message })
        form.reset()
        toast('Help request sent')
        refresh()
      }}
    >
      <div>
        <label htmlFor="h-who" className="label">Who can help?</label>
        <select id="h-who" name="helper_id" required className="input" defaultValue="">
          <option value="" disabled>Choose a teammate</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="h-about" className="label">About <span className="font-normal text-ink-soft">(optional)</span></label>
        <input id="h-about" name="about" maxLength={200} defaultValue={task?.title} className="input" placeholder="e.g. Brand guidelines, client call" />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="h-msg" className="label">What do you need?</label>
        <textarea id="h-msg" name="message" required rows={3} maxLength={2000} className="input" placeholder="e.g. Can you show me how to export the report as PDF?" />
      </div>
      {msg && <div className="sm:col-span-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <div className="sm:col-span-2">
        <button className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? 'Sending…' : 'Ask for help'}</button>
      </div>
    </form>
  )
}

type Msg = { id: string; author: string; name: string; body: string; at: string; createdAt: string; edited: boolean; deleted: boolean }

/** Chat-style thread: bubbles, edit/delete menu on your own messages, delivery ticks, composer. */
export function HelpThread({ id, solved, about, me, unread, canMarkRead, otherReadAt, canDelete, first, replies }: {
  id: string; solved: boolean; about: string | null; me: string; unread: boolean; canMarkRead: boolean
  otherReadAt: string | null; canDelete: boolean; first: Msg; replies: Msg[]
}) {
  const root = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  async function call(path: string, method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, unknown> = {}, success?: string) {
    setBusy(true)
    setError(null)
    const r = await api(path, method, body)
    setBusy(false)
    if (!r.ok) { setError(r.details?.[0]?.message ?? r.message); return false }
    if (success) toast(success)
    refresh()
    return true
  }

  // Opening a thread with new messages marks it seen (powers the other side's double tick).
  useEffect(() => {
    const details = root.current?.closest('details')
    if (!details || !canMarkRead) return
    const mark = () => { if (details.open && unread) void api(`/api/help/${id}/read`).then(() => router.refresh()) }
    mark()
    details.addEventListener('toggle', mark)
    return () => details.removeEventListener('toggle', mark)
  }, [id, unread, canMarkRead, router])

  const all = [first, ...replies]
  const lastMine = [...all].reverse().find((m) => m.author === me && !m.deleted)
  const seen = !!lastMine && !!otherReadAt && otherReadAt >= lastMine.createdAt

  return (
    <div ref={root} className="border-t border-line">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
          {about && <><IconTag className="size-3.5 shrink-0" /><span className="truncate">{about}</span></>}
        </span>
        <button type="button" disabled={busy} onClick={() => call(`/api/help/${id}/status`, 'POST', { solved: !solved }, solved ? 'Reopened' : 'Marked as solved')} className="btn-secondary btn-sm shrink-0">
          {solved ? <><IconUndo className="size-3.5" />Reopen</> : <><IconCheck className="size-3.5" />Mark as solved</>}
        </button>
      </div>

      <ul className="space-y-1.5 px-3 pb-3 sm:px-4">
        {all.map((m, i) => (
          <Bubble key={m.id} m={m} mine={m.author === me} busy={busy}
            onEdit={(text) => call(i === 0 ? `/api/help/${id}` : `/api/help/replies/${m.id}`, 'PATCH', { message: text })}
            onDelete={i === 0 ? undefined : () => call(`/api/help/replies/${m.id}`, 'DELETE', {}, 'Message deleted')}
            receipt={m === lastMine ? (seen ? 'seen' : 'sent') : null} />
        ))}
      </ul>

      {error && <div className="px-4 pb-3"><Notice tone="error">{error}</Notice></div>}

      <div className="border-t border-line bg-canvas/50 px-3 py-2.5 sm:px-4">
        {solved ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-ink-soft">Solved. Reopen to continue the conversation.</p>
            {canDelete && (confirmDelete ? (
              <span className="flex shrink-0 gap-1">
                <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
                <button type="button" className="btn-danger btn-sm" disabled={busy} onClick={() => call(`/api/help/${id}`, 'DELETE', {}, 'Conversation deleted')}>Delete</button>
              </span>
            ) : (
              <button type="button" className="btn-ghost btn-sm shrink-0 text-danger hover:text-danger" onClick={() => setConfirmDelete(true)}>
                <IconTrash className="size-3.5" />Delete conversation
              </button>
            ))}
          </div>
        ) : (
          <>
            <form
              className="flex items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault()
                const form = e.currentTarget
                if (await call(`/api/help/${id}/replies`, 'POST', { body: new FormData(form).get('body') })) form.reset()
              }}
            >
              <label htmlFor={`r-${id}`} className="sr-only">Message</label>
              <input id={`r-${id}`} name="body" required maxLength={2000} autoComplete="off" enterKeyHint="send" className="input min-w-0 flex-1" placeholder="Write a message" />
              <button aria-label="Send" disabled={busy} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-brand text-white hover:bg-brand-strong disabled:opacity-50 md:size-10">
                <IconSend className="size-[18px]" />
              </button>
            </form>
            {canDelete && (
              <div className="mt-1.5 flex justify-end">
                {confirmDelete ? (
                  <span className="flex items-center gap-3 text-xs">
                    <span className="text-ink-soft">Delete this request for everyone?</span>
                    <button type="button" className="text-ink-soft hover:text-ink" onClick={() => setConfirmDelete(false)}>Cancel</button>
                    <button type="button" className="font-medium text-danger" disabled={busy} onClick={() => call(`/api/help/${id}`, 'DELETE', {}, 'Conversation deleted')}>Delete</button>
                  </span>
                ) : (
                  <button type="button" className="text-xs text-ink-soft hover:text-danger" onClick={() => setConfirmDelete(true)}>Delete request</button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Receipt({ state }: { state: 'sent' | 'seen' }) {
  return state === 'seen'
    ? <IconCheckDouble className="size-4 text-info" label="Seen" />
    : <IconCheck className="size-4" label="Sent" />
}

function Bubble({ m, mine, busy, onEdit, onDelete, receipt }: {
  m: Msg; mine: boolean; busy: boolean; onEdit: (text: string) => Promise<boolean>; onDelete?: () => Promise<boolean>; receipt: 'sent' | 'seen' | null
}) {
  const [mode, setMode] = useState<'view' | 'menu' | 'edit' | 'confirm'>('view')
  const side = mine ? 'items-end' : 'items-start'

  if (m.deleted) {
    return (
      <li className={`flex flex-col ${side}`}>
        <p className="rounded-lg px-3 py-1.5 text-[13px] italic text-ink-soft ring-1 ring-line ring-inset">This message was deleted</p>
      </li>
    )
  }
  return (
    <li className={`group/msg flex flex-col ${side}`}>
      {!mine && <span className="mb-0.5 px-1 text-xs font-medium text-ink-soft">{m.name}</span>}
      {mode === 'edit' ? (
        <form
          className="w-full max-w-[85%] space-y-1.5"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await onEdit(String(new FormData(e.currentTarget).get('text') ?? ''))) setMode('view')
          }}
        >
          <label htmlFor={`e-${m.id}`} className="sr-only">Edit message</label>
          <input id={`e-${m.id}`} name="text" defaultValue={m.body} required maxLength={2000} autoFocus className="input" />
          <span className="flex justify-end gap-1">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setMode('view')}>Cancel</button>
            <button disabled={busy} className="btn-primary btn-sm">Save</button>
          </span>
        </form>
      ) : (
        <div className={`flex max-w-[85%] items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`}>
          <p className={`min-w-0 whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[15px] leading-[1.4] ${mine ? 'rounded-br-[6px] bg-brand text-white' : 'rounded-bl-[6px] bg-bubble text-ink'}`}>
            <Linkify text={m.body} className={`break-all font-medium underline underline-offset-2 ${mine ? 'text-white' : 'text-brand'}`} />
          </p>
          {mine && (
            <div className="relative shrink-0">
              <button
                type="button"
                aria-label="Message options"
                aria-haspopup="menu"
                aria-expanded={mode === 'menu' || mode === 'confirm'}
                className="icon-btn size-8"
                onClick={() => setMode(mode === 'view' ? 'menu' : 'view')}
              >
                <IconMore className="size-4" />
              </button>
              {(mode === 'menu' || mode === 'confirm') && (
                <div role="menu" className="rise-in absolute right-0 bottom-full z-10 mb-1 w-48 overflow-hidden rounded-lg border border-line bg-surface py-1 text-sm shadow-lg">
                  {mode === 'menu' ? (
                    <>
                      <button role="menuitem" type="button" className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-canvas" onClick={() => setMode('edit')}>
                        <IconPencil className="size-4 text-ink-soft" />Edit message
                      </button>
                      {onDelete && (
                        <button role="menuitem" type="button" className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-danger hover:bg-canvas" onClick={() => setMode('confirm')}>
                          <IconTrash className="size-4" />Delete message
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2 px-3 py-2">
                      <p className="text-xs text-ink-soft">Delete for everyone?</p>
                      <span className="flex justify-end gap-1">
                        <button role="menuitem" type="button" className="btn-ghost btn-sm" onClick={() => setMode('view')}>Cancel</button>
                        <button role="menuitem" type="button" disabled={busy} className="btn-danger btn-sm" onClick={async () => { if (onDelete && !(await onDelete())) setMode('view') }}>Delete</button>
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <span className={`mt-0.5 flex items-center gap-1 px-1 text-[11px] text-ink-soft ${mine ? 'pr-10' : ''}`}>
        {m.at}{m.edited && <span>· Edited</span>}
        {receipt && <Receipt state={receipt} />}
      </span>
    </li>
  )
}
