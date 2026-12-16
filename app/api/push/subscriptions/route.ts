// GET    /api/push/subscriptions — your registered devices
// POST   /api/push/subscriptions — register this browser for push (owner = caller)
// DELETE /api/push/subscriptions — forget it (e.g. on sign-out)
// Tags: FR-008 SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { pushEndpointSchema, pushSubscriptionSchema } from '@/lib/validation/schemas'

export const GET = route({ limit: 60 }, async ({ supabase }) => unwrap(await supabase.rpc('my_push_devices')))

export const POST = route({ body: pushSubscriptionSchema, limit: 20 }, async ({ body, supabase }) =>
  unwrap(await supabase.rpc('save_push_subscription', { p_endpoint: body.endpoint, p_p256dh: body.keys.p256dh, p_auth: body.keys.auth, p_device: body.device ?? null })),
)

export const DELETE = route({ body: pushEndpointSchema, limit: 20 }, async ({ body, supabase }) =>
  unwrap(await supabase.rpc('delete_push_subscription', { p_endpoint: body.endpoint })),
)
