// GET /api/notifications — the caller's own notifications (RLS), paginated.  Tags: FR-008 AC-07
import { route, unwrap } from '@/lib/api/handler'
import { paginationSchema } from '@/lib/validation/schemas'

export const GET = route({ body: paginationSchema }, async ({ body: p, supabase, user }) => {
  const from = (p.page - 1) * p.per_page
  const res = await supabase
    .from('notifications')
    .select('id,type,payload,task_id,report_id,created_at,read_at', { count: 'exact' })
    .eq('recipient_id', user.id)
    .order('created_at', { ascending: false })
    .range(from, from + p.per_page - 1)
  return { items: unwrap(res), total: res.count ?? 0, page: p.page, per_page: p.per_page }
})
