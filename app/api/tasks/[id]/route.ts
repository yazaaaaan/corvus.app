// GET /api/tasks/:id (detail + permitted history) · PATCH (edit before execution)
// Tags: FR-003 FR-005 FR-006 AC-03
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { updateTaskSchema } from '@/lib/validation/schemas'

export const GET = route<{ id: string }>({}, async ({ params, supabase }) => {
  const id = requireUuid(params.id)
  const task = unwrap(await supabase.from('tasks').select('*').eq('id', id).maybeSingle())
  if (!task) throw new ApiError(404, 'not_found', 'Task not found.')
  const [events, comments, attachments] = await Promise.all([
    supabase.from('task_events').select('id,event_type,from_status,to_status,actor_id,metadata,created_at').eq('task_id', id).order('created_at').limit(200),
    supabase.from('task_comments').select('id,kind,body,url,author_id,created_at').eq('task_id', id).order('created_at').limit(200),
    supabase.from('task_attachments').select('id,filename,content_type,size_bytes,uploaded_by,created_at').eq('task_id', id).order('created_at'),
  ])
  return { task, events: unwrap(events), comments: unwrap(comments), attachments: unwrap(attachments) }
})

export const PATCH = route<{ id: string }, typeof updateTaskSchema>({ body: updateTaskSchema, limit: 60 }, async ({ params, body, supabase }) =>
  unwrap(
    await supabase.rpc('update_task', {
      p_task_id: requireUuid(params.id),
      p_title: body.title,
      p_planned_date: body.planned_date,
      p_description: body.description,
      p_expected_output: body.expected_output,
      p_acceptance_criteria: body.acceptance_criteria,
      p_priority: body.priority,
      p_due_at: body.due_at,
      p_expected_version: body.expected_version,
    }),
  ),
)
