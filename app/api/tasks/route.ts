// GET /api/tasks (scoped by RLS, filtered, paginated) · POST /api/tasks (admin)
// Tags: FR-003 FR-013 AC-01 AC-03 §12 pagination
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { createTaskSchema, taskFilterSchema } from '@/lib/validation/schemas'

export const GET = route({ body: taskFilterSchema }, async ({ body: f, supabase }) => {
  const ctx = await apiContext()
  let q = supabase
    .from('tasks')
    .select('id,title,status,priority,planned_date,due_at,assignee_id,submitted_at,approved_at,updated_at', { count: 'exact' })
    .eq('organization_id', ctx.organization.id)
  if (f.date) q = q.eq('planned_date', f.date)
  if (f.status) q = q.eq('status', f.status)
  if (f.priority) q = q.eq('priority', f.priority)
  if (f.assignee) q = q.eq('assignee_id', f.assignee)
  const from = (f.page - 1) * f.per_page
  const { data, count, error } = await q
    .order('planned_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range(from, from + f.per_page - 1)
  unwrap({ data, error })
  return { items: data, page: f.page, per_page: f.per_page, total: count ?? 0 }
})

export const POST = route({ body: createTaskSchema, limit: 60 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(
    await supabase.rpc('create_task', {
      p_organization_id: ctx.organization.id,
      p_title: body.title,
      p_planned_date: body.planned_date,
      p_description: body.description,
      p_expected_output: body.expected_output,
      p_acceptance_criteria: body.acceptance_criteria,
      p_priority: body.priority,
      p_due_at: body.due_at,
      p_assignee_id: body.assignee_id,
      p_request_id: body.request_id ?? null,
    }),
  )
})
