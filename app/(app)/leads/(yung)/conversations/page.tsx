// Conversations: reply threads with intent + stage. Escalations, interested
// prospects and closing deals come first and stand out. Reply text is
// untrusted and shown as plain text.  Tags: LEADS SEC-XSS
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadCompanies, loadConversations, loadPendingOutbox, loadProspects } from '@/lib/leads/load'
import { meetingsByProspect } from '@/lib/meetings/load'
import { intentMeta, isDate, isHot, personName, stageLabel, stageTone } from '@/lib/leads/metrics'
import { dateInZone, formatDateTime } from '@/lib/dates'
import { EmptyState, Notice } from '@/components/ui/states'
import { createClient } from '@/lib/supabase/server'
import { Pill, PlainText } from '../../ui'

export const metadata: Metadata = { title: 'Lead conversations' }

export default async function LeadConversations() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const tz = ctx.organization.timezone
  const [convos, prospects, companies, pending, meetings, profile] = await Promise.all([loadConversations(org, 300), loadProspects(org), loadCompanies(org), loadPendingOutbox(org), meetingsByProspect(org),
    createClient().then((sb) => sb.from('company_profiles').select('booking_url').eq('organization_id', org).maybeSingle<{ booking_url: string }>())])
  const bookingUrl = profile.data?.booking_url ?? ''
  const people = new Map(prospects.map((p) => [p.yung_id, p]))
  const firms = new Map(companies.map((c) => [c.yung_id, c]))
  const draftFor = new Set(pending.filter((o) => o.kind === 'reply').map((o) => o.conversation_yung_id))
  const ordered = [...convos.filter(isHot), ...convos.filter((c) => !isHot(c))]

  return (
    <>
      <Notice tone="info">
        Bookings on {bookingUrl ? <span className="font-medium">{bookingUrl}</span> : 'your Calendly'} are fetched from Calendly automatically. Yung&apos;s show here as <b>Booked by Yung</b>; every booking is in <Link className="link" href="/meetings">Meetings</Link>.
      </Notice>
      {!ordered.length ? <div className="mt-4"><EmptyState title="No replies yet." /></div> : (
        <ul className="mt-4 space-y-3">
          {ordered.map((c) => {
            const p = people.get(c.prospect_yung_id)
            const firm = p ? firms.get(p.company_yung_id) : undefined
            const im = intentMeta(c.intent)
            const hot = isHot(c)
            const last = c.thread.at(-1)
            const mt = meetings.get(c.prospect_yung_id)
            return (
              <li key={c.id} className={`card ${c.intent === 'escalate' ? 'border-l-4 border-l-danger' : hot ? 'border-l-4 border-l-success' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{personName(p)}{p?.title && <span className="font-normal text-ink-soft">, {p.title}</span>}</p>
                    <p className="muted">{firm?.name ?? 'Unknown company'}{isDate(c.yung_updated_at) && ` · updated ${formatDateTime(c.yung_updated_at, tz)}`}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Pill tone={im.tone}>{im.label}</Pill>
                    {c.stage && <Pill tone={stageTone(c.stage)}>{stageLabel(c.stage)}</Pill>}
                    {mt && <Pill tone="success">Booked by Yung · {formatDateTime(mt.start_at, tz)}</Pill>}
                  </div>
                </div>
                {mt && <Link href={'/meetings?date=' + dateInZone(tz, new Date(mt.start_at))} className="link mt-2 inline-block text-sm">See the meeting →</Link>}
                {draftFor.has(c.yung_id) && <Link href="/leads/approvals" className="link mt-2 inline-block text-sm">Yung drafted a reply — review it →</Link>}
                {last && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm">
                      <span className="text-ink-soft">{last.sender === 'prospect' ? 'They wrote' : 'Yung wrote'}: </span>
                      {last.content.slice(0, 140)}{last.content.length > 140 ? '…' : ''}
                      <span className="text-ink-soft"> · {c.thread.length} {c.thread.length === 1 ? 'message' : 'messages'}</span>
                    </summary>
                    <ol className="mt-3 space-y-2">
                      {c.thread.map((m, i) => (
                        <li key={i} className={`rounded-lg border p-3 ${m.sender === 'prospect' ? 'border-brand/40 bg-brand/5' : 'border-line'}`}>
                          <p className="mb-1 text-xs text-ink-soft">{m.sender === 'prospect' ? 'Prospect' : 'Yung'}{isDate(m.timestamp) && ` · ${formatDateTime(m.timestamp, tz)}`}</p>
                          <PlainText text={m.content} />
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
