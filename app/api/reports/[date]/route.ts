// GET /api/reports/:date — closed snapshot (latest version) or live preview.
// Tags: FR-011 AC-09 AC-10
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireDate } from '@/lib/api/params'
import { loadReport } from '@/lib/reports/load'

export const GET = route<{ date: string }>({}, async ({ params, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  return loadReport(supabase, ctx.organization.id, requireDate(params.date))
})
