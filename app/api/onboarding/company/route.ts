// POST /api/onboarding/company — someone who signed up creates their company
// and becomes its owner (create_my_company checks the sign-up; one per sign-up).
// Tags: FR-001 FR-002 SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { createCompanySchema } from '@/lib/validation/schemas'

export const POST = route({ body: createCompanySchema, limit: 5 }, async ({ body, supabase }) =>
  unwrap(await supabase.rpc('create_my_company', { p_name: body.name, p_timezone: body.timezone })))
