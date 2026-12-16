// POST /api/reports/:date/close — admin only; creates immutable snapshot.  Tags: FR-011 FR-012 AC-10
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireDate } from '@/lib/api/params'
import { closeReportSchema } from '@/lib/validation/schemas'

export const POST = route<{ date: string }, typeof closeReportSchema>({ body: closeReportSchema, limit: 20 }, async ({ params, body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(
    await supabase.rpc('close_daily_report', {
      p_organization_id: ctx.organization.id,
      p_report_date: requireDate(params.date),
      p_summary: body.summary,
      p_blockers: body.blockers,
      p_notes: body.notes,
      p_carry_forward: body.carry_forward,
    }),
  )
})
