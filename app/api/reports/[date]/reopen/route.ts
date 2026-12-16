// POST /api/reports/:date/reopen — admin + reason; audited.  Tags: AC-11
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { requireDate } from '@/lib/api/params'
import { reopenReportSchema } from '@/lib/validation/schemas'

export const POST = route<{ date: string }, typeof reopenReportSchema>({ body: reopenReportSchema, limit: 20 }, async ({ params, body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const report = unwrap(
    await supabase
      .from('daily_reports')
      .select('id')
      .eq('organization_id', ctx.organization.id)
      .eq('report_date', requireDate(params.date))
      .maybeSingle<{ id: string }>(),
  )
  if (!report) throw new ApiError(404, 'not_found', 'Report not found.')
  return unwrap(await supabase.rpc('reopen_daily_report', { p_report_id: report.id, p_reason: body.reason }))
})
