// Ask any teammate for help, with short reply threads. Visible to the people
// involved and admins (RLS on help_requests / help_replies).  Tags: team help
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { formatDateTime } from '@/lib/dates'
import { uuid } from '@/lib/validation/schemas'
import type { HelpReply, HelpRequest } from '@/lib/types'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { AutoRefresh } from '@/components/ui/auto-refresh'
import { PhoneCollapsible } from '@/components/ui/phone-collapsible'
import { AskHelpForm, HelpThread, OpenFromHash } from './forms'
import { IconChevronDown, IconPencil } from '@/components/ui/icons'

export const metadata: Metadata = { title: 'Help' }

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const ctx = await requireContext()
  const supabase = await createClient()
  const preTask = (await searchParams).task
  const [members, { data: requests }, { data: task }] = await Promise.all([
    getMembers(ctx.organization.id),
    supabase.from('help_requests').select('*').eq('organization_id', ctx.organization.id)
      .order('status').order('created_at', { ascending: false }).limit(60).returns<HelpRequest[]>(),
    // "Ask a teammate for help" from a task page pre-fills About (RLS: own tasks only).
    preTask && uuid.safeParse(preTask).success
      ? supabase.from('tasks').select('id,title').eq('id', preTask).eq('assignee_id', ctx.userId).maybeSingle<{ id: string; title: string }>()
      : Promise.resolve({ data: null }),
  ])
  const ids = (requests ?? []).map((r) => r.id)
  const { data: replies } = ids.length
    ? await supabase.from('help_replies').select('*').in('request_id', ids).order('created_at').returns<HelpReply[]>()
    : { data: [] as HelpReply[] }
  const names = nameMap(members)
  const who = (id: string) => (id === ctx.userId ? 'You' : names.get(id) ?? 'Former member')
  const tz = ctx.organization.timezone
  const isAdmin = ctx.role === 'admin'

  const groups = [
    { title: 'Asked of you', list: (requests ?? []).filter((r) => r.helper_id === ctx.userId) },
    { title: 'Your requests', list: (requests ?? []).filter((r) => r.requester_id === ctx.userId) },
    { title: 'Other team requests', list: (requests ?? []).filter((r) => r.helper_id !== ctx.userId && r.requester_id !== ctx.userId) },
  ]

  return (
    <>
      <PageHeader title="Help" description="Stuck? Ask any teammate. They get an alert and can reply here." />
      {/* Live updates are primary; this re-checks every 5s while a thread is open, 20s otherwise. */}
      <AutoRefresh seconds={60} fastSeconds={15} fastWhen="details[data-thread][open]" />
      <OpenFromHash />
      <PhoneCollapsible className="card mb-6" defaultOpen={!!task} summary={<span className="flex items-center gap-2 text-base"><IconPencil className="size-4 text-ink-soft" />Ask a teammate</span>}>
        <h2 className="h2 mb-3 hidden md:block">Ask a teammate</h2>
        <div className="pb-3 md:pb-0">
          <AskHelpForm
            people={members.filter((m) => m.status === 'active' && m.user_id !== ctx.userId).map((m) => ({ id: m.user_id, name: m.name }))}
            task={task ?? undefined}
          />
        </div>
      </PhoneCollapsible>

      {!requests?.length && <EmptyState title="No help requests yet." />}
      <div className="space-y-6">
        {groups.map((g) => g.list.length > 0 && (
          <section key={g.title} aria-label={g.title}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-soft">
              {g.title} <span className="font-normal normal-case">· {g.list.filter((r) => r.status === 'open').length} open</span>
            </h2>
            <ul className="space-y-2">
              {g.list.map((r) => {
                const thread = (replies ?? []).filter((x) => x.request_id === r.id)
                const last = thread.at(-1)
                const mine = ctx.userId === r.requester_id ? 'requester' : ctx.userId === r.helper_id ? 'helper' : null
                const myReadAt = mine === 'requester' ? r.requester_read_at : mine === 'helper' ? r.helper_read_at : null
                const otherReadAt = mine === 'requester' ? r.helper_read_at : mine === 'helper' ? r.requester_read_at : null
                const lastFromOther = [...thread].reverse().find((x) => x.author_id !== ctx.userId && !x.deleted_at)
                  ?? (r.requester_id !== ctx.userId ? { created_at: r.created_at } : undefined)
                const unread = !!mine && !!lastFromOther && (!myReadAt || lastFromOther.created_at > myReadAt)
                return (
                <li key={r.id}>
                  {/* Collapsed tab; tap to expand. Not controlled by React, so live refreshes keep it open. */}
                  <details id={`h-${r.id}`} data-thread className={`group card scroll-mt-28 p-0 sm:p-0 ${r.status === 'solved' ? 'opacity-80' : ''}`}>
                    <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                      <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-canvas text-sm font-semibold text-ink-soft ring-1 ring-line">
                        {(mine === 'helper' ? who(r.requester_id) : who(r.helper_id)).slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate ${unread ? 'font-semibold' : 'font-medium'}`}>{r.task_title ?? r.message}</span>
                        <span className={`block truncate text-sm ${unread ? 'text-ink' : 'text-ink-soft'}`}>
                          {who(r.requester_id)} → {who(r.helper_id)}
                          {last ? ` · ${who(last.author_id)}: ${last.deleted_at ? 'Message deleted' : last.body}` : ` · ${formatDateTime(r.created_at, tz)}`}
                        </span>
                      </span>
                      {unread && <span className="size-2 shrink-0 rounded-full bg-info" aria-label="New messages" />}
                      <span className={`status shrink-0 ${r.status === 'open' ? 'text-warn' : 'text-success'}`}>
                        {r.status === 'open' ? 'Open' : 'Solved'}
                      </span>
                      <IconChevronDown className="size-4 shrink-0 text-ink-soft transition-transform duration-200 group-open:rotate-180" />
                    </summary>
                    <HelpThread
                      id={r.id}
                      solved={r.status === 'solved'}
                      about={r.task_title}
                      me={ctx.userId}
                      unread={unread}
                      canMarkRead={!!mine}
                      otherReadAt={otherReadAt}
                      canDelete={r.requester_id === ctx.userId || (r.status === 'solved' && (r.helper_id === ctx.userId || isAdmin))}
                      first={{ id: r.id, author: r.requester_id, name: who(r.requester_id), body: r.message, at: formatDateTime(r.created_at, tz), createdAt: r.created_at, edited: !!r.edited_at, deleted: false }}
                      replies={thread.map((x) => ({ id: x.id, author: x.author_id, name: who(x.author_id), body: x.body, at: formatDateTime(x.created_at, tz), createdAt: x.created_at, edited: !!x.edited_at, deleted: !!x.deleted_at }))}
                    />
                  </details>
                </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
