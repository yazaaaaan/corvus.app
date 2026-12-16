// Notifications (recipient-scoped by RLS), paginated.  Tags: FR-008 AC-07
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/dates'
import { describeNotification } from '@/lib/notifications/format'
import { NOTIFICATION_LABEL } from '@/lib/tasks/labels'
import { paginationSchema } from '@/lib/validation/schemas'
import type { Notification } from '@/lib/types'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { DeleteAllRead, MarkAllRead, NotificationRow, OpenNotification } from './actions'
import { Linkify } from '@/components/ui/linkify'
import { IconCalendar } from '@/components/ui/icons'

export const metadata: Metadata = { title: 'Notifications' }

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const ctx = await requireContext()
  const p = paginationSchema.parse({ page: (await searchParams).page ?? 1 })
  const supabase = await createClient()
  const from = (p.page - 1) * p.per_page
  const { data, count } = await supabase
    .from('notifications')
    .select('*', { count: 'exact' })
    .eq('recipient_id', ctx.userId)
    .order('created_at', { ascending: false })
    .range(from, from + p.per_page - 1)
    .returns<Notification[]>()
  const tz = ctx.organization.timezone
  const pages = Math.max(1, Math.ceil((count ?? 0) / p.per_page))

  return (
    <>
      <PageHeader title="Notifications">
        {data?.some((n) => !n.read_at) && <MarkAllRead />}
        {data?.some((n) => n.read_at) && <DeleteAllRead />}
      </PageHeader>
      {!data?.length ? (
        <EmptyState title="No notifications yet." />
      ) : (
        <ul className="card divide-y divide-line p-0">
          {data.map((n) => {
            const { href, detail, highlight } = describeNotification(n)
            const refused = n.type === 'sign_in_refused' // detail reads "email tried to sign in (why)"
            const title = refused ? detail : typeof n.payload.title === 'string' ? n.payload.title : null
            return (
              <NotificationRow key={n.id} id={n.id} unread={!n.read_at} highlight={highlight}>
                <div className="min-w-0 flex-1">
                  <p className={`flex items-center gap-1.5 text-sm ${highlight ? 'font-semibold text-info' : 'font-medium'}`}>
                    {highlight && <IconCalendar className="size-4 shrink-0" />}
                    {NOTIFICATION_LABEL[n.type] ?? n.type}
                  </p>
                  {title && <p className="truncate text-sm">{title}</p>}
                  {typeof n.payload.feedback === 'string' && <p className="mt-1 whitespace-pre-wrap text-sm text-ink-soft">“<Linkify text={n.payload.feedback} />”</p>}
                  {!refused && typeof n.payload.reason === 'string' && <p className="mt-1 text-sm text-ink-soft">Reason: <Linkify text={n.payload.reason} /></p>}
                  <p className="text-xs text-ink-soft">{formatDateTime(n.created_at, tz)}</p>
                </div>
                <OpenNotification id={n.id} href={href} unread={!n.read_at} />
              </NotificationRow>
            )
          })}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label="Pagination" className="mt-4 flex justify-end gap-2">
          {p.page > 1 && <Link className="btn-secondary" href={`/notifications?page=${p.page - 1}`}>Newer</Link>}
          {p.page < pages && <Link className="btn-secondary" href={`/notifications?page=${p.page + 1}`}>Older</Link>}
        </nav>
      )}
    </>
  )
}
