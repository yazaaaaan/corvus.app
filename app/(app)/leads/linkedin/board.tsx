'use client'
// Scout's board. The server sends every prospect once; tabs, niches, sending
// IDs, follow-ups and pages are filtered here in the browser (the URL still
// changes, so links, reloads and the back button work), so switching costs no
// server work. After a single-person action the row is replaced with the row
// the database sent back — never a guess — instead of re-rendering the page.
// Bulk actions still reload from the server, which also resets this copy.
// Profile text and replies are untrusted and shown as plain text only.
// Tags: LEADS SEC-XSS UX-RESPONSIVE UX-STATES
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { countByView, DAILY_SOFT_CAP, followupDue, nextFollowupAt, pickView, profileLink, STATUS_LABEL, VERDICT_LABEL, VIEWS, type LinkedinLead, type Niche, type ThreadMessage, type ViewKey } from '@/lib/linkedin/message'
import { dateInZone } from '@/lib/dates'
import { EmptyState, Notice } from '@/components/ui/states'
import { Pill, PlainText } from '../ui'
import { AddNiche, BulkMove, BulkRetry, BulkStep, DmBox, LeadActions, NicheAdmin, ProspectDialog, RememberSender } from './controls'
import { AutoWrite, PasteDialog } from './paste-dialog'
import { PasteReplyDialog } from './reply-dialog'
import { ScoutContext, type ScoutStore } from './store'

export type BoardId = { id: string; code: string; person: string; status: string }

/** A copy of server data that local changes can update; a fresh server render replaces it. */
function useLocalCopy<T>(fromServer: T) {
  const [base, setBase] = useState(fromServer)
  const [value, setValue] = useState(fromServer)
  if (base !== fromServer) { setBase(fromServer); setValue(fromServer) }
  return [value, setValue] as const
}

// ----------------------------------------------------------- constants ----
const VERDICT_TONE: Record<NonNullable<LinkedinLead['reply_verdict']>, string> = { qualified: 'success', maybe: 'warn', not_qualified: 'neutral' }
const TONE: Record<LinkedinLead['status'], string> = {
  new: 'neutral', requested: 'neutral', accepted: 'warn', messaged: 'info', replied: 'warn', interested: 'success', no_reply: 'neutral', skipped: 'neutral',
}
/** One line under the tabs: what to do on this tab. */
const HOW: Record<ViewKey, string> = {
  connect: 'Press “Find on LinkedIn” (it searches in the account you’re logged into), send a connection request with no note, then press “Request sent” (or tick several below).',
  requested: 'When someone accepts on LinkedIn, press “Accepted” (or tick several below). Scout then writes their first DM.',
  accepted: 'Check Scout’s first DM, copy it into the LinkedIn chat, send it, then press “Sent”.',
  messaged: 'Waiting for them. When they answer on LinkedIn, press “Paste their reply”. No reply by day 3, 7 and 14 → they move to Follow up.',
  followup: 'No reply yet. Scout writes a short follow-up (1 on day 3, 2 on day 7, the last on day 14). Copy, send, press “Sent”. If they replied, press “Paste their reply” instead.',
  replied: 'Scout judged their reply and drafted your answer. Edit if needed, copy, send, then press “Sent”.',
  interested: 'Qualified and interested. Keep the conversation going toward a call.',
  no_reply: 'No reply after 3 follow-ups. They rest for 15 days, then move to Second try (one per person).',
  retry: 'The break is over. Pick a different sending ID below; they go back to To connect for a new request from that ID.',
  skipped: 'People you chose not to contact. Restore anyone to put them back.',
}
const PAGE_SIZE = 25

/** Changes the URL without asking the server for anything; the board re-filters. */
function go(href: string, e: React.MouseEvent, toTop = false) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return // new tab etc.: a normal link
  e.preventDefault()
  window.history.pushState(null, '', href)
  if (toTop) window.scrollTo({ top: 0 })
}
function FilterLink({ href, current, className, toTop, children }: { href: string; current?: boolean; className: string; toTop?: boolean; children: React.ReactNode }) {
  return <a href={href} aria-current={current ? 'page' : undefined} className={className} onClick={(e) => go(href, e, toTop)}>{children}</a>
}

// --------------------------------------------------------------- board ----
export function ScoutBoard(props: {
  leads: LinkedinLead[]; threads: ThreadMessage[]; ids: BoardId[]; niches: Niche[]
  isAdmin: boolean; ready: boolean; timezone: string; now: number
}) {
  const { ids, niches, isAdmin, ready, timezone, now } = props
  const [allLeads, setLeads] = useLocalCopy(props.leads)
  const [messages, setMessages] = useLocalCopy(props.threads)

  const store = useMemo<ScoutStore>(() => ({
    apply: (lead) => setLeads((ls) => (ls.some((l) => l.id === lead.id) ? ls.map((l) => (l.id === lead.id ? { ...l, ...lead } : l)) : [lead, ...ls])),
    addMessage: (m) => setMessages((ms) => [...ms, m]),
    dropLastMessage: (leadId) => setMessages((ms) => {
      const i = ms.findLastIndex((m) => m.lead_id === leadId)
      return i < 0 ? ms : [...ms.slice(0, i), ...ms.slice(i + 1)]
    }),
    remove: (leadId) => setLeads((ls) => ls.filter((l) => l.id !== leadId)),
  }), [setLeads, setMessages])

  const threads = useMemo(() => {
    const t = new Map<string, ThreadMessage[]>()
    for (const m of messages) t.set(m.lead_id, [...(t.get(m.lead_id) ?? []), m])
    return t
  }, [messages])

  const sp = useSearchParams()
  const get = useCallback((k: string) => sp.get(k) ?? undefined, [sp])

  // Filters: ?niche=<id>|none and ?sender=<sending ID>|none|all (empty = all).
  const niche = niches.find((n) => n.id === get('niche')) ?? null
  const nicheKey = niche ? niche.id : get('niche') === 'none' ? 'none' : ''
  const sender = ids.find((i) => i.id === get('sender')) ?? null
  const senderKey = sender ? sender.id : get('sender') === 'none' ? 'none' : ''
  const inNiche = (l: LinkedinLead) => nicheKey === '' || (nicheKey === 'none' ? l.niche_id === null : l.niche_id === nicheKey)
  const fromSender = (l: LinkedinLead) => senderKey === '' || (senderKey === 'none' ? l.outreach_id === null : l.outreach_id === senderKey)
  const leads = allLeads.filter((l) => inNiche(l) && fromSender(l))
  // Each bar counts within the other bar's choice.
  const perNiche = new Map<string, number>()
  for (const l of allLeads.filter(fromSender)) perNiche.set(l.niche_id ?? 'none', (perNiche.get(l.niche_id ?? 'none') ?? 0) + 1)
  const perSender = new Map<string, number>()
  for (const l of allLeads.filter(inNiche)) perSender.set(l.outreach_id ?? 'none', (perSender.get(l.outreach_id ?? 'none') ?? 0) + 1)
  const nicheName = new Map(niches.map((n) => [n.id, n.name]))
  const q = (show: string | null, nk: string, sk: string = senderKey || 'all') => {
    const u = new URLSearchParams()
    if (show) u.set('show', show)
    if (nk) u.set('niche', nk)
    if (sk) u.set('sender', sk)
    const s = u.toString()
    return `/leads/linkedin${s ? `?${s}` : ''}`
  }

  const counts = countByView(leads, now)
  const view = pickView(get('show'), counts)
  const current = VIEWS.find((v) => v.key === view)!
  const inView = leads.filter((l) => current.match(l, now))
  // Follow up tab: three sections — follow-up 1, 2 and 3 (?fu=1|2|3); opens on the first with anyone due.
  const fuCounts = [1, 2, 3].map((n) => inView.filter((l) => l.followups_sent + 1 === n).length)
  const fu = view === 'followup'
    ? ([1, 2, 3].includes(Number(get('fu'))) ? Number(get('fu')) : (fuCounts.findIndex((c) => c > 0) + 1 || 1))
    : 0
  const shown = fu ? inView.filter((l) => l.followups_sent + 1 === fu) : inView
  // 25 per page, newest batch first (like Sales Navigator); old batches move back a page.
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const page = Math.min(Math.max(1, Number.parseInt(get('page') ?? '1', 10) || 1), pages)
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const senders = ids.filter((i) => i.status === 'active').map((i) => ({ id: i.id, code: i.code, person: i.person }))
  const codeOf = new Map(ids.map((i) => [i.id, i.person]))
  // Connection requests sent today, per sending ID (safe pace is about 20 a day).
  const today = dateInZone(timezone)
  const requestedToday = new Map<string, number>()
  for (const l of leads) {
    if (l.requested_at && dateInZone(timezone, new Date(l.requested_at)) === today) {
      const k = l.outreach_id ?? ''
      requestedToday.set(k, (requestedToday.get(k) ?? 0) + 1)
    }
  }
  const people = pageRows.map((l) => ({ id: l.id, name: l.name }))
  const everyone = shown.map((l) => ({ id: l.id, name: l.name }))
  const pageHref = (n: number) => `${q(view, nicheKey)}${fu ? `&fu=${fu}` : ''}${n > 1 ? `&page=${n}` : ''}`

  // A page number past the end (people moved out): show the URL that matches.
  useEffect(() => {
    const raw = Number.parseInt(get('page') ?? '1', 10) || 1
    if (raw !== page && raw > 1) window.history.replaceState(null, '', pageHref(page))
  })

  return (
    <ScoutContext.Provider value={store}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <nav aria-label="Niches" className="flex flex-wrap gap-2">
          {[{ key: '', label: 'All niches', n: allLeads.filter(fromSender).length }, ...niches.map((x) => ({ key: x.id, label: x.name, n: perNiche.get(x.id) ?? 0 })),
            ...((perNiche.get('none') ?? 0) > 0 ? [{ key: 'none', label: 'No niche', n: perNiche.get('none') ?? 0 }] : [])].map((x) => (
            <FilterLink key={x.key || 'all'} href={q(null, x.key)} current={x.key === nicheKey}
              className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-medium ${x.key === nicheKey ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-soft hover:text-ink'}`}>
              {x.label} <span className="tabular-nums">{x.n}</span>
            </FilterLink>
          ))}
        </nav>
        <AddNiche />
        {isAdmin && niche && <NicheAdmin niche={niche} />}
      </div>

      <RememberSender current={get('sender') ?? null} valid={[...ids.map((i) => i.id), 'none', 'all']} />
      <nav aria-label="Sending IDs" className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
        {[{ key: 'all', label: 'All IDs', n: allLeads.filter(inNiche).length },
          ...ids.filter((i) => i.status === 'active' || (perSender.get(i.id) ?? 0) > 0).map((i) => ({ key: i.id, label: i.person, n: perSender.get(i.id) ?? 0 })),
          ...((perSender.get('none') ?? 0) > 0 ? [{ key: 'none', label: 'No ID', n: perSender.get('none') ?? 0 }] : [])].map((x) => {
          const active = x.key === (senderKey || 'all')
          return (
            <FilterLink key={x.key} href={q(null, nicheKey, x.key)} current={active}
              className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-medium ${active ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-soft hover:text-ink'}`}>
              {x.label} <span className="tabular-nums">{x.n}</span>
            </FilterLink>
          )
        })}
      </nav>

      <nav aria-label="Scout" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
        {VIEWS.map((v) => (
          <FilterLink key={v.key} href={q(v.key, nicheKey)} current={v.key === view}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${v.key === view ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
            {v.label} <span className="tabular-nums text-ink-soft">{counts[v.key]}</span>
          </FilterLink>
        ))}
      </nav>

      {view === 'followup' && (
        <nav aria-label="Follow-ups" className="mt-3 flex flex-wrap gap-2">
          {[1, 2, 3].map((n) => (
            <FilterLink key={n} href={`${q('followup', nicheKey)}&fu=${n}`} current={n === fu}
              className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-medium ${n === fu ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-soft hover:text-ink'}`}>
              Follow-up {n} <span className="tabular-nums">{fuCounts[n - 1]}</span>
            </FilterLink>
          ))}
        </nav>
      )}

      <div className="mt-5 mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="muted max-w-2xl">{HOW[view]}</p>
        <div className="flex flex-wrap gap-2">
          <PasteDialog senders={senders} canRead={ready} niches={niches} defaultNiche={niche?.id ?? null} defaultSender={sender?.id ?? null} />
          <ProspectDialog senders={senders} niches={niches} defaultNiche={niche?.id ?? null} defaultSender={sender?.id ?? null} trigger="Add prospect" />
        </div>
      </div>

      <div className="mb-4 space-y-2">
        {!ready && <Notice tone="info">Gemini isn’t connected yet (GEMINI_API_KEY in Vercel). Until then, write DMs yourself; pasting pages and judging replies need it.</Notice>}
        {requestedToday.size > 0 && (
          <ul className="flex flex-wrap gap-2 text-sm" aria-label="Requests sent today">
            {[...requestedToday.entries()].map(([k, n]) => (
              <li key={k || 'none'}>
                <Pill tone={n >= DAILY_SOFT_CAP ? 'warn' : 'neutral'}>
                  {k ? codeOf.get(k) ?? 'Unknown ID' : 'No ID'}: {n} requests today{n >= DAILY_SOFT_CAP ? ' — that’s a full day, stop here' : ''}
                </Pill>
              </li>
            ))}
          </ul>
        )}
      </div>

      {(view === 'connect' || view === 'requested' || view === 'retry') && people.length > 0 && (
        <div className="mb-3 flex flex-wrap items-start gap-2">
          {view === 'connect' && <BulkMove people={shown.map((l) => ({ id: l.id, name: l.name, sender: l.outreach_id }))} senders={senders} startPage={page} />}
          {view === 'connect' && <BulkStep people={everyone} step="request" label="Mark several as requested" aiReady={ready} startPage={page} />}
          {view === 'requested' && <BulkStep people={everyone} step="accept" label="Mark several as accepted" aiReady={ready} startPage={page} />}
          {view === 'retry' && <BulkRetry people={shown.map((l) => ({ id: l.id, name: l.name, sender: l.outreach_id, tried: [...l.tried_ids, ...(l.outreach_id ? [l.outreach_id] : [])] }))} senders={senders} startPage={page} />}
        </div>
      )}
      {(view === 'accepted' || view === 'followup') && ready && <div className="mb-3"><AutoWrite ids={pageRows.filter((l) => !l.draft).map((l) => l.id)} /></div>}

      {shown.length === 0
        ? <EmptyState title={leads.length ? 'Nobody here right now.' : 'No LinkedIn prospects yet.'}>
            {leads.length ? 'Pick another tab above.' : niche ? `No prospects in ${niche.name} yet. Press “Paste from Sales Navigator” to bring in a page of 25.` : 'Press “Paste from Sales Navigator” to bring in a page of 25.'}
          </EmptyState>
        : (
          <>
            <Pager page={page} pages={pages} total={shown.length} href={pageHref} />
            <ul className="space-y-3">
              {pageRows.map((l) => {
                const thread = threads.get(l.id) ?? []
                const link = profileLink(l)
                const isSalesNav = l.profile_url.includes('/sales/')
                const due = followupDue(l, now)
                const dmDue = l.status === 'accepted' || l.status === 'replied' || l.status === 'interested' || due
                const nextFu = nextFollowupAt(l)
                const dmLabel = due ? `Follow-up ${l.followups_sent + 1} of 3 (Scout’s draft — edit freely)`
                  : l.status === 'accepted' ? 'First DM (Scout’s draft — edit freely)' : 'Your reply (Scout’s draft — edit freely)'
                // What the database will file this DM as (same rule as send_linkedin_message).
                const kind: ThreadMessage['kind'] = l.status === 'accepted' ? 'first_dm' : l.status === 'replied' || l.status === 'interested' ? 'message' : 'followup'
                const sent = { kind, attempt: l.attempt }
                return (
                  <li key={l.id}>
                    <article className="card space-y-3" aria-label={l.name}>
                      <header className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="font-semibold break-words">
                            {l.name}{l.headline && <span className="font-normal text-ink-soft"> · {l.headline}</span>}
                          </h2>
                          <p className="muted break-words">
                            {[l.company, l.outreach_id ? `from ${codeOf.get(l.outreach_id) ?? 'unknown ID'}` : null].filter(Boolean).join(' · ') || '—'}
                            {' · '}
                            {isSalesNav
                              ? <a href={l.profile_url} target="_blank" rel="noopener noreferrer" className="link">Sales Navigator ↗</a>
                              : <a href={link.href} target="_blank" rel="noopener noreferrer" className="link">Profile ↗</a>}
                          </p>
                          <p className="mt-1 text-sm"><span className="font-medium">Signal:</span> {l.buying_signal}{!niche && l.niche_id && nicheName.get(l.niche_id) ? <span className="text-ink-soft"> · {nicheName.get(l.niche_id)}</span> : null}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Pill tone={TONE[l.status]}>{STATUS_LABEL[l.status]}</Pill>
                          {l.reply_verdict && <Pill tone={VERDICT_TONE[l.reply_verdict]}>{VERDICT_LABEL[l.reply_verdict]}</Pill>}
                          {l.attempt > 1 && <Pill tone="info">2nd try</Pill>}
                          {due && <Pill tone="warn">Follow-up {l.followups_sent + 1} due</Pill>}
                          {!due && nextFu && <Pill tone="neutral">Follow-up {l.followups_sent + 1} on {nextFu.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: timezone })}</Pill>}
                          {l.status === 'no_reply' && l.cooldown_until && new Date(l.cooldown_until).getTime() > now && l.attempt < 2 &&
                            <Pill tone="neutral">Back on {new Date(l.cooldown_until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: timezone })}</Pill>}
                          <ProspectDialog lead={l} senders={senders} niches={niches} trigger="Edit details" triggerClass="btn-ghost btn-sm" />
                        </div>
                      </header>

                      {thread.length > 0 && (
                        <section aria-label="Conversation" className="space-y-2">
                          {l.reply_reason && <p className="text-sm text-ink-soft">Scout: {l.reply_reason}</p>}
                          <ol className="max-h-96 space-y-2 overflow-y-auto">
                            {thread.map((m, i) => (
                              <li key={i} className={`rounded-lg p-2.5 text-sm ${m.direction === 'out' ? 'ml-6 bg-brand/5' : 'mr-6 bg-canvas'}`}>
                                <p className="mb-1 text-xs font-medium text-ink-soft">
                                  {m.direction === 'out' ? (m.kind === 'first_dm' ? 'You · first DM' : m.kind === 'followup' ? 'You · follow-up' : 'You') : l.name}
                                  {l.attempt > 1 && <span> · {m.attempt === l.attempt ? '2nd try' : '1st try'}</span>}
                                </p>
                                <PlainText text={m.body} />
                              </li>
                            ))}
                          </ol>
                        </section>
                      )}

                      {dmDue && (l.draft
                        ? <DmBox key={l.draft} id={l.id} draft={l.draft} profileUrl={link.href} direct={link.direct} label={dmLabel} sent={sent} />
                        : <DmBox key={`empty-${l.id}`} id={l.id} draft="" profileUrl={link.href} direct={link.direct} sent={sent}
                            label={due ? `Follow-up ${l.followups_sent + 1} of 3 (write it, or press “Write with Scout”)` : l.status === 'accepted' ? 'First DM (write it, or press “Write with Scout”)' : 'Your reply'} />)}

                      {(l.about || l.recent_posts || l.notes) && (
                        <details className="text-sm">
                          <summary className="cursor-pointer text-ink-soft">What we know about them</summary>
                          <div className="mt-2 space-y-2">
                            {l.about && <div><p className="font-medium">About</p><PlainText text={l.about} className="max-h-48 overflow-y-auto" /></div>}
                            {l.recent_posts && <div><p className="font-medium">Recent posts</p><PlainText text={l.recent_posts} className="max-h-48 overflow-y-auto" /></div>}
                            {l.notes && <div><p className="font-medium">Notes</p><PlainText text={l.notes} /></div>}
                          </div>
                        </details>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {(l.status === 'messaged' || l.status === 'replied' || l.status === 'interested' || l.status === 'no_reply') && (
                          <PasteReplyDialog id={l.id} name={l.name} again={l.status === 'replied' || l.status === 'interested'} ready={ready} attempt={l.attempt} />
                        )}
                        <LeadActions lead={l} isAdmin={isAdmin} aiReady={ready} followupDue={due} />
                      </div>
                    </article>
                  </li>
                )
              })}
            </ul>
            <Pager page={page} pages={pages} total={shown.length} href={pageHref} />
          </>
        )}
    </ScoutContext.Provider>
  )
}

/** Page links, Sales Navigator style: newest 25 are page 1. */
function Pager({ page, pages, total, href }: { page: number; pages: number; total: number; href: (n: number) => string }) {
  if (pages <= 1) return <p className="my-2 text-xs text-ink-soft">{total} {total === 1 ? 'prospect' : 'prospects'}</p>
  // Show the first, last, and two either side of the current page.
  const nums = [...new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2])].filter((n) => n >= 1 && n <= pages).sort((x, y) => x - y)
  const from = (page - 1) * PAGE_SIZE + 1
  const to = Math.min(page * PAGE_SIZE, total)
  return (
    <nav aria-label="Pages" className="my-2 flex flex-wrap items-center gap-1 text-sm">
      <span className="mr-2 text-xs text-ink-soft">{from}–{to} of {total}</span>
      {page > 1 ? <FilterLink href={href(page - 1)} toTop className="btn-ghost btn-sm">‹ Previous</FilterLink> : <span className="btn-ghost btn-sm opacity-40" aria-disabled="true">‹ Previous</span>}
      {nums.map((n, i) => (
        <span key={n} className="flex items-center">
          {i > 0 && n - nums[i - 1]! > 1 && <span className="px-1 text-ink-soft">…</span>}
          <FilterLink href={href(n)} current={n === page} toTop
            className={`min-w-8 rounded-md px-2 py-1 text-center tabular-nums ${n === page ? 'bg-brand text-white' : 'text-ink-soft hover:bg-canvas hover:text-ink'}`}>{n}</FilterLink>
        </span>
      ))}
      {page < pages ? <FilterLink href={href(page + 1)} toTop className="btn-ghost btn-sm">Next ›</FilterLink> : <span className="btn-ghost btn-sm opacity-40" aria-disabled="true">Next ›</span>}
    </nav>
  )
}
