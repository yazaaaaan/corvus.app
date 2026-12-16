// POST /api/tasks/:id/archive → public.archive_task() (delete a cancelled task; admin)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const POST = route<{ id: string }>({ limit: 60 }, async ({ params, supabase }) =>
  unwrap(await supabase.rpc('archive_task', { p_task_id: requireUuid(params.id) })),
)
