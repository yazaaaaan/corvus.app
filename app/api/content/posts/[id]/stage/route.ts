// POST /api/content/posts/:id/stage — move a post along the board.  Tags: CONTENT SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { contentStageSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof contentStageSchema>({ body: contentStageSchema, limit: 240 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('set_content_stage', { p_id: requireUuid(params.id), p_stage: body.stage })))
