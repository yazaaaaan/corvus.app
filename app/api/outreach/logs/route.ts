// POST   /api/outreach/logs — any active member saves an ID's numbers for a day
//        (saving again replaces that day).
// DELETE /api/outreach/logs?outreach_id=&date= — undo a day's log (whoever saved
//        it, or an admin).  Tags: OUTREACH SEC-AUTHZ (save_outreach_log, delete_outreach_log)
import { route, unwrap } from '@/lib/api/handler'
import { requireDate, requireUuid } from '@/lib/api/params'
import { outreachLogSchema } from '@/lib/validation/schemas'

export const POST = route({ body: outreachLogSchema, limit: 240 }, async ({ body, supabase }) =>
  unwrap(await supabase.rpc('save_outreach_log', {
    p_outreach_id: body.outreach_id, p_date: body.date, p_sent: body.sent, p_accepted: body.accepted, p_messages: body.messages,
    p_replies: body.replies, p_positive: body.positive, p_followups: body.followups, p_comments: body.comments, p_notes: body.notes,
  })))

export const DELETE = route({ limit: 60 }, async ({ req, supabase }) => {
  const q = new URL(req.url).searchParams
  unwrap(await supabase.rpc('delete_outreach_log', {
    p_outreach_id: requireUuid(q.get('outreach_id') ?? undefined), p_date: requireDate(q.get('date') ?? undefined),
  }))
  return { ok: true }
})
