// GET    /api/docs/:id[?download=1] — 60-second signed URL to a doc file (or the
//        link itself). PDFs and images open in the browser on the storage
//        domain, never on ours; everything else downloads.
// DELETE /api/docs/:id — admin removes a doc and its stored file.
// Tags: SEC-FILES SEC-AUTHZ (RLS on team_docs + storage.objects)
import { NextResponse } from 'next/server'
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'

const VIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
type Doc = { kind: 'file' | 'link'; url: string | null; storage_path: string | null; filename: string | null; content_type: string | null }

export const GET = route<{ id: string }>({ limit: 60 }, async ({ req, params, supabase }) => {
  const doc = unwrap(await supabase.from('team_docs').select('kind,url,storage_path,filename,content_type')
    .eq('id', requireUuid(params.id)).maybeSingle<Doc>())
  if (!doc) throw new ApiError(404, 'not_found', 'Document not found.')
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
  if (doc.kind === 'link') return NextResponse.redirect(doc.url!, { status: 303, headers })
  const download = new URL(req.url).searchParams.has('download') || !VIEWABLE.has(doc.content_type ?? '')
  const { data, error } = await supabase.storage.from('team-docs')
    .createSignedUrl(doc.storage_path!, 60, download ? { download: doc.filename! } : undefined)
  if (error || !data) throw new ApiError(404, 'not_found', 'Document not found.')
  return NextResponse.redirect(data.signedUrl, { status: 303, headers })
})

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) => {
  const doc = unwrap(await supabase.rpc('delete_doc', { p_doc_id: requireUuid(params.id) })) as Doc
  // Best effort: the row is gone either way; an orphaned file is unreachable.
  if (doc.storage_path) await supabase.storage.from('team-docs').remove([doc.storage_path])
  return { ok: true }
})
