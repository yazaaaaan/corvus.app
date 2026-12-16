// POST /api/help — ask a teammate for help (optionally about one of your tasks).
// Tags: team help SEC-AUTHZ (checked in ask_for_help)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { askHelpSchema } from '@/lib/validation/schemas'

export const POST = route({ body: askHelpSchema, limit: 20 }, async ({ body, supabase }) => {
  const ctx = await apiContext()
  return unwrap(await supabase.rpc('ask_for_help', {
    p_organization_id: ctx.organization.id, p_helper_id: body.helper_id, p_message: body.message, p_task_id: body.task_id, p_about: body.task_id ? null : body.about ?? null,
  }))
})
