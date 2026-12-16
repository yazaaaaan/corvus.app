// Leads table: company, founder, email status, why they fit, stage, score.
// Filters live in the URL; ?open= is a row's internal uuid (no names or
// emails in URLs).  Tags: LEADS SEC-PII
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadCompanies, loadConversations, loadOutboxFor, loadProspects, loadStages } from '@/lib/leads/load'
import { meetingsByProspect, type Meeting } from '@/lib/meetings/load'
import {
  EMAIL_STATUS, FIT_FILTERS, emailStatus, isDate, fitReasons, hasSignal, intentMeta, outboxMeta, personName, scoreOf, stageLabel, stageTone,
  type LeadCompany, type LeadProspect,
} from '@/lib/leads/metrics'
import { dateInZone, formatDateTime } from '@/lib/dates'
import { uuid } from '@/lib/validation/schemas'
import { EmptyState } from '@/components/ui/states'
import { Chip } from '../../../outreach/ui'
import { Drawer } from '../drawer'
import { Pill, PlainText } from '../../ui'

export const metadata: Metadata = { title: 'Leads' }

const SHOWN = 300
type Row = { key: string; company: LeadCompany | undefined; prospect: LeadProspect | undefined; stage: string; intent: string; meeting?: Meeting }
type Search = { stage?: string; email?: string; signal?: string; open?: string }

const STAGE_FILTERS = [
  { v: 'new', label: 'Not contacted' },
  { v: 'contacted', label: 'Contacted' },
  { v: 'engaged', label: 'Replied' },
  { v: 'meeting', label: 'Meeting booked' },
  { v: 'closing', label: 'Closing' },
  { v: 'closed', label: 'Closed' },
]
function stageBucket(r: Row): string {
  const s = r.stage
  if (!r.prospect) return 'none'
  if (r.meeting) return 'meeting'
  if (['closed_won', 'closed_lost', 'closed', 'lost', 'opted_out'].includes(s)) return 'closed'
  if (['negotiating', 'closing', 'meeting'].includes(s)) return 'closing'
  if (['engaged', 'qualifying', 'presenting', 'replied'].includes(s)) return 'engaged'
  if (s === 'initial_outreach' || s === 'contacted') return 'contacted'
  return 'new'
}

export default async function LeadsList({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const sp = await searchParams
  const [companies, prospects, stages, meetings] = await Promise.all([loadCompanies(org), loadProspects(org), loadStages(org), meetingsByProspect(org)])

  if (!companies.length && !prospects.length) {
    return <EmptyState title="No leads yet.">Yung adds companies and founders here as it finds them.</EmptyState>
  }

  const byCompany = new Map(companies.map((c) => [c.yung_id, c]))
  const withPeople = new Set(prospects.map((p) => p.company_yung_id))
  const rows: Row[] = [
    ...prospects.map((p) => {
      const conv = stages.get(p.yung_id)
      return { key: p.id, company: byCompany.get(p.company_yung_id), prospect: p, stage: conv?.stage || p.status, intent: conv?.intent ?? '', meeting: meetings.get(p.yung_id) }
    }),
    // Companies where Yung hasn't found a founder yet still show.
    ...companies.filter((c) => !withPeople.has(c.yung_id)).map((c) => ({ key: c.id, company: c, prospect: undefined, stage: '', intent: '' })),
  ]

  const emailKey = (p?: LeadProspect) => (p && EMAIL_STATUS[p.email_status] ? p.email_status : 'none')
  const filtered = rows.filter((r) =>
    (!sp.stage || stageBucket(r) === sp.stage)
    && (!sp.email || emailKey(r.prospect) === sp.email)
    && (!sp.signal || hasSignal(r.company?.signals ?? [], sp.signal)))

  const params = { stage: sp.stage, email: sp.email, signal: sp.signal }
  const href = (patch: Partial<Search>) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...params, ...patch })) if (v) q.set(k, v)
    const s = q.toString()
    return `/leads/people${s ? `?${s}` : ''}`
  }
  const toggle = (k: keyof Search, v: string) => href({ [k]: sp[k] === v ? undefined : v, open: undefined })

  const openRow = sp.open && uuid.safeParse(sp.open).success ? rows.find((r) => r.key === sp.open) : undefined

  return (
    <>
      <div className="space-y-2">
        <FilterRow label="Stage">{STAGE_FILTERS.map((f) => <Chip key={f.v} href={toggle('stage', f.v)} on={sp.stage === f.v}>{f.label}</Chip>)}</FilterRow>
        <FilterRow label="Email">
          {Object.entries(EMAIL_STATUS).map(([k, m]) => <Chip key={k} href={toggle('email', k)} on={sp.email === k}>{m.label}</Chip>)}
          <Chip href={toggle('email', 'none')} on={sp.email === 'none'}>None yet</Chip>
        </FilterRow>
        <FilterRow label="Signal">{FIT_FILTERS.map((f) => <Chip key={f.code} href={toggle('signal', f.code)} on={sp.signal === f.code}>{f.label}</Chip>)}</FilterRow>
      </div>

      <p className="muted mt-4 mb-2">
        {filtered.length} of {rows.length} {rows.length === 1 ? 'lead' : 'leads'}
        {filtered.length > SHOWN && ` · showing the first ${SHOWN}; narrow with the filters`}
        {(sp.stage || sp.email || sp.signal) && <> · <Link className="link" href="/leads/people">Clear filters</Link></>}
      </p>

      {filtered.length === 0 ? <EmptyState title="No leads match these filters." /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr><th scope="col">Company</th><th scope="col">Founder</th><th scope="col">Email</th><th scope="col">Why they fit</th><th scope="col">Stage</th><th scope="col" className="text-right">Score</th></tr>
            </thead>
            <tbody>
              {filtered.slice(0, SHOWN).map((r) => {
                const em = emailStatus(r.prospect?.email_status ?? '')
                const reasons = fitReasons(r.company?.signals ?? [])
                const score = scoreOf(r.prospect?.score ?? null)
                return (
                  <tr key={r.key}>
                    <td className="min-w-40">
                      <Link href={href({ open: r.key })} scroll={false} className="link font-medium">{r.company?.name || r.company?.domain || 'Unknown company'}</Link>
                      {r.company?.website && <span className="block text-xs text-ink-soft">{r.company.domain || r.company.website}</span>}
                    </td>
                    <td className="min-w-36">
                      {r.prospect ? <>{personName(r.prospect)}<span className="block text-xs text-ink-soft">{r.prospect.title}</span></> : <span className="text-ink-soft">Not found yet</span>}
                    </td>
                    <td className="min-w-44">
                      {r.prospect?.email ? <span className="block break-all text-sm">{r.prospect.email}</span> : null}
                      {r.prospect && <Pill tone={em.tone}>{em.label}</Pill>}
                    </td>
                    <td className="min-w-48 text-sm">{reasons.length ? reasons.join(' · ') : <span className="text-ink-soft">—</span>}</td>
                    <td>{r.meeting
                      ? <Pill tone="success">Meeting {formatDateTime(r.meeting.start_at, ctx.organization.timezone)}</Pill>
                      : r.prospect ? <Pill tone={stageTone(r.stage)}>{stageLabel(r.stage)}</Pill> : <span className="text-ink-soft">—</span>}</td>
                    <td className="text-right tabular-nums">{score ?? '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {openRow && <LeadDrawer org={org} row={openRow} closeHref={href({ open: undefined })} timeZone={ctx.organization.timezone} />}
    </>
  )
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
      <span className="w-14 shrink-0 text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</span>
      {children}
    </div>
  )
}

async function LeadDrawer({ org, row, closeHref, timeZone }: { org: string; row: Row; closeHref: string; timeZone: string }) {
  const p = row.prospect
  const c = row.company
  const [emails, convos] = p ? await Promise.all([loadOutboxFor(org, p.yung_id), loadConversations(org, 300)]) : [[], []]
  const thread = p ? convos.filter((x) => x.prospect_yung_id === p.yung_id) : []
  const title = p ? `${personName(p)}${c ? ` · ${c.name}` : ''}` : c?.name ?? 'Lead'

  return (
    <Drawer title={title} closeHref={closeHref}>
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        {c?.website && <><dt className="text-ink-soft">Website</dt><dd><a className="link break-all" href={c.website} target="_blank" rel="noopener noreferrer nofollow">{c.domain || c.website}</a></dd></>}
        {c?.industry && <><dt className="text-ink-soft">Industry</dt><dd>{c.industry}</dd></>}
        {c?.location && <><dt className="text-ink-soft">Location</dt><dd>{c.location}</dd></>}
        {c?.company_size && <><dt className="text-ink-soft">Size</dt><dd>{c.company_size}</dd></>}
        {p && <><dt className="text-ink-soft">Founder</dt><dd>{personName(p)}{p.title && `, ${p.title}`}</dd></>}
        {p?.email && <><dt className="text-ink-soft">Email</dt><dd className="break-all">{p.email} <Pill tone={emailStatus(p.email_status).tone}>{emailStatus(p.email_status).label}</Pill></dd></>}
        {p?.linkedin_url && <><dt className="text-ink-soft">LinkedIn</dt><dd><a className="link" href={p.linkedin_url} target="_blank" rel="noopener noreferrer nofollow">Profile</a></dd></>}
        {p && <><dt className="text-ink-soft">Stage</dt><dd><Pill tone={stageTone(row.stage)}>{stageLabel(row.stage)}</Pill>{row.intent && <> <Pill tone={intentMeta(row.intent).tone}>{intentMeta(row.intent).label}</Pill></>}</dd></>}
      </dl>
      {c?.description && <PlainText className="mt-3 text-ink-soft" text={c.description} />}

      {p && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
          {row.meeting
            ? <p className="text-sm"><Pill tone="success">Booked by Yung</Pill> <b className="ml-1">{formatDateTime(row.meeting.start_at, timeZone)}</b>{' '}
                <Link className="link" href={'/meetings?date=' + dateInZone(timeZone, new Date(row.meeting.start_at))}>Open in Meetings →</Link></p>
            : <p className="muted">No meeting booked yet. Calendly bookings appear here automatically.</p>}
        </div>
      )}

      <h3 className="mt-5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">Signals ({c?.signals.length ?? 0})</h3>
      {c?.signals.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {c.signals.map((s) => (
            <li key={s.code} className="px-3 py-2">
              <span className="font-medium">{s.label || s.code}</span>
              {s.value && <span className="text-ink-soft">: {s.value}</span>}
              {s.evidence_url && <a className="link ml-1.5 text-xs" href={s.evidence_url} target="_blank" rel="noopener noreferrer nofollow">evidence ↗</a>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">No positive signals recorded.</p>}

      {p?.personalization_notes && (
        <>
          <h3 className="mt-5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">Yung&apos;s notes</h3>
          <PlainText text={p.personalization_notes} />
        </>
      )}

      {p && (
        <>
          <h3 className="mt-5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">Emails ({emails.length})</h3>
          {emails.length ? (
            <ul className="space-y-2">
              {emails.map((e) => (
                <li key={e.id} className="rounded-lg border border-line p-3">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                    <span>{e.kind === 'reply' ? 'Reply' : `Step ${e.step ?? '?'}`}</span>
                    <Pill tone={outboxMeta(e.status).tone}>{outboxMeta(e.status).label}</Pill>
                    {e.sent_at && <span>{formatDateTime(e.sent_at, timeZone)}</span>}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">{e.subject || '(no subject)'}</summary>
                    <PlainText className="mt-2" text={e.body} />
                  </details>
                  {e.error && <p className="mt-1 text-xs text-danger">{e.error}</p>}
                </li>
              ))}
            </ul>
          ) : <p className="muted">No emails yet.</p>}

          <h3 className="mt-5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">Thread</h3>
          {thread.length && thread.some((t) => t.thread.length) ? (
            <ol className="space-y-2">
              {thread.flatMap((t) => t.thread).map((m, i) => (
                <li key={i} className={`rounded-lg border p-3 ${m.sender === 'prospect' ? 'border-brand/40 bg-brand/5' : 'border-line'}`}>
                  <p className="mb-1 text-xs text-ink-soft">{m.sender === 'prospect' ? 'Prospect' : 'Yung'}{isDate(m.timestamp) && ` · ${formatDateTime(m.timestamp, timeZone)}`}</p>
                  <PlainText text={m.content} />
                </li>
              ))}
            </ol>
          ) : <p className="muted">No replies yet.</p>}
        </>
      )}
    </Drawer>
  )
}
