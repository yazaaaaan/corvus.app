// POST /api/tasks/:id/remind — admin nudges the task's owner (optional note).
// Tags: FR-008 SEC-AUTHZ (checked in remind_task_owner)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { remindTaskSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof remindTaskSchema>({ body: remindTaskSchema, limit: 30 }, async ({ params, body, supabase }) => {
  unwrap(await supabase.rpc('remind_task_owner', { p_task_id: requireUuid(params.id), p_note: body.note ?? null }))
  return { ok: true }
})
