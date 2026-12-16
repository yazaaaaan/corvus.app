// Docs: shared files and links. Admins add and remove; everyone can open.
// Tags: SEC-FILES (RLS: members of the organization only)
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { formatDateTime } from '@/lib/dates'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { IconLink, IconPaperclip } from '@/components/ui/icons'
import { Linkify } from '@/components/ui/linkify'
import { AddLink, DeleteDoc, UploadDoc } from './controls'

export const metadata: Metadata = { title: 'Docs' }

type Doc = {
  id: string; title: string; description: string; kind: 'file' | 'link'; url: string | null
  content_type: string | null; size_bytes: number | null; created_by: string; created_at: string
}

const TYPE_LABEL: Record<string, string> = {
  'application/pdf': 'PDF', 'image/png': 'Image', 'image/jpeg': 'Image', 'image/webp': 'Image', 'text/plain': 'Text',
  'text/csv': 'CSV', 'application/zip': 'ZIP', 'application/msword': 'Word', 'application/vnd.ms-excel': 'Excel',
  'application/vnd.ms-powerpoint': 'PowerPoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
}
// Opened in the browser (on the storage domain); everything else downloads.
const VIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
function host(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return 'Link' }
}

export default async function DocsPage() {
  const ctx = await requireContext()
  const isAdmin = ctx.role === 'admin'
  const supabase = await createClient()
  const [{ data: docs }, members] = await Promise.all([
    supabase.from('team_docs').select('id,title,description,kind,url,content_type,size_bytes,created_by,created_at')
      .eq('organization_id', ctx.organization.id).order('created_at', { ascending: false }).returns<Doc[]>(),
    getMembers(ctx.organization.id),
  ])
  const names = nameMap(members)

  return (
    <>
      <PageHeader title="Docs" description="Files and links for the whole team.">
        {isAdmin && <><AddLink /><UploadDoc organizationId={ctx.organization.id} /></>}
      </PageHeader>
      {!docs?.length ? (
        <EmptyState title={isAdmin ? 'No docs yet. Upload a file or add a link.' : 'No docs yet.'} />
      ) : (
        <ul className="card divide-y divide-line p-0">
          {docs.map((d) => {
            const file = d.kind === 'file'
            const meta = file ? `${TYPE_LABEL[d.content_type ?? ''] ?? 'File'} · ${size(d.size_bytes ?? 0)}` : host(d.url ?? '')
            return (
              <li key={d.id} className="flex flex-wrap items-start gap-3 p-4">
                <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-soft">
                  {file ? <IconPaperclip className="size-5" /> : <IconLink className="size-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <a href={`/api/docs/${d.id}`} target="_blank" rel="noopener noreferrer" className="link font-medium">{d.title}</a>
                  {d.description && <p className="mt-0.5 whitespace-pre-wrap text-sm"><Linkify text={d.description} /></p>}
                  <p className="mt-1 text-xs text-ink-soft">{meta} · added by {names.get(d.created_by) ?? 'an admin'} · {formatDateTime(d.created_at, ctx.organization.timezone)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={`/api/docs/${d.id}`} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm">
                    {!file ? 'Open link' : VIEWABLE.has(d.content_type ?? '') ? 'View' : 'Open'}
                  </a>
                  {file && <a href={`/api/docs/${d.id}?download=1`} className="btn-ghost btn-sm">Download</a>}
                  {isAdmin && <DeleteDoc id={d.id} title={d.title} />}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
