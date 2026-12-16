// Content reads (RLS: admins only for now).  Tags: CONTENT
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { ContentMedia, ContentPerson, ContentPost, Kind } from '@/lib/content/types'
import type { Carousel } from '@/lib/content/carousel'

const PERSON_COLS = 'id, kind, name, linkedin_url, role, posts_per_week, status, start_date, writer_id, designer_id, notes, voice, pillars, audience, avoid, sample_posts'
const POST_COLS = 'id, person_id, topic, stage, due_date, owner_id, notes, post_url, media_url, posted_at, created_at, draft, draft_source, angle'

export async function loadPeople(orgId: string, kind?: Kind) {
  const supabase = await createClient()
  let q = supabase.from('content_people').select(PERSON_COLS).eq('organization_id', orgId)
  if (kind) q = q.eq('kind', kind)
  const { data } = await q.order('name').limit(1000).returns<ContentPerson[]>()
  return data ?? []
}

export async function loadPerson(orgId: string, id: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('content_people').select(PERSON_COLS).eq('organization_id', orgId).eq('id', id).maybeSingle<ContentPerson>()
  return data
}

export async function loadPosts(orgId: string, opts: { personId?: string; personIds?: string[] } = {}) {
  const supabase = await createClient()
  let q = supabase.from('content_posts').select(POST_COLS).eq('organization_id', orgId)
  if (opts.personId) q = q.eq('person_id', opts.personId)
  if (opts.personIds) q = q.in('person_id', opts.personIds.length ? opts.personIds : ['00000000-0000-0000-0000-000000000000'])
  const { data } = await q.order('due_date', { ascending: true, nullsFirst: false }).order('created_at').limit(5000).returns<ContentPost[]>()
  return data ?? []
}

/** Images for these posts, newest first, with 1-hour viewing links for the ready ones (admins only, by RLS). */
export async function loadMedia(orgId: string, postIds: string[]) {
  if (postIds.length === 0) return []
  const supabase = await createClient()
  const { data } = await supabase.from('content_media').select('id, post_id, model, aspect_ratio, status, storage_path, error, created_at')
    .eq('organization_id', orgId).in('post_id', postIds).order('created_at', { ascending: false }).limit(500).returns<ContentMedia[]>()
  const rows = data ?? []
  const paths = rows.filter((m) => m.status === 'ready' && m.storage_path).map((m) => m.storage_path!)
  const urls = new Map<string, string>()
  if (paths.length) {
    const { data: signed } = await supabase.storage.from('content-media').createSignedUrls(paths, 3600)
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl)
  }
  return rows.map((m) => ({ ...m, url: m.storage_path ? urls.get(m.storage_path) ?? null : null }))
}
export type MediaWithUrl = Awaited<ReturnType<typeof loadMedia>>[number]

/** Carousels for these posts (admins only, by RLS). */
export async function loadCarousels(orgId: string, postIds: string[]) {
  if (postIds.length === 0) return new Map<string, Carousel>()
  const supabase = await createClient()
  const { data } = await supabase.from('content_carousels').select('post_id, slides, theme, accent, cover_media_id, updated_at')
    .eq('organization_id', orgId).in('post_id', postIds).returns<Carousel[]>()
  return new Map((data ?? []).map((c) => [c.post_id, c]))
}
