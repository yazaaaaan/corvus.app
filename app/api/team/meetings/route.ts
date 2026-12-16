// POST /api/team/meetings — admin schedules a team meeting and notifies invitees.
// Tags: FR-008 SEC-AUTHZ (checked in schedule_meeting)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { scheduleMeetingSchema } from '@/lib/validation/schemas'

export const POST = route({ body: scheduleMeetingSchema, limit: 20 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('schedule_meeting', {
    p_organization_id: ctx.organization.id, p_title: body.title, p_link: body.link, p_starts_at: body.starts_at,
    p_invitee_ids: body.invitee_ids, p_notes: body.notes,
  }))
})
