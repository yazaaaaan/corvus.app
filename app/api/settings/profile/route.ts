// PATCH /api/settings/profile — own name + notification preference.  Tags: §13 preferences
import { route, unwrap } from '@/lib/api/handler'
import { profileSchema } from '@/lib/validation/schemas'

export const PATCH = route({ body: profileSchema, limit: 10 }, async ({ body, supabase }) =>
  unwrap(await supabase.rpc('update_my_profile', { p_full_name: body.full_name, p_notify_email: body.notify_email ?? null })),
)
