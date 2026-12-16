// PATCH /api/settings/organization — name + timezone (admin).  Tags: RPT-TZ §8 Settings
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { orgSettingsSchema } from '@/lib/validation/schemas'

export const PATCH = route({ body: orgSettingsSchema, limit: 10 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(
    await supabase.rpc('update_organization', { p_organization_id: ctx.organization.id, p_name: body.name, p_timezone: body.timezone }),
  )
})
