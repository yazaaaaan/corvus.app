// One person's content board: posts by stage (Idea → … → Posted). Notes and
// links are shown as plain text / plain links only.  Tags: CONTENT SEC-XSS UX-RESPONSIVE
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { getMembers, nameMap } from '@/lib/data/members'
import { loadCarousels, loadMedia, loadPerson, loadPosts } from '@/lib/content/load'
import { KIND_LABEL, STAGE_LABEL, STAGES } from '@/lib/content/types'
import { dateInZone, formatDate } from '@/lib/dates'
import { uuid } from '@/lib/validation/schemas'
import { Pill, PlainText } from '../../../leads/ui'
import { DeleteBin, PersonDialog, PostDialog, StageMover } from '../../controls'
import { DraftDialog, IdeasButton, VoiceDialog } from '../../ai-controls'
import { ImageDialog, MediaStrip, UploadImage } from '../../image-controls'
import { CarouselDialog } from '../../carousel-editor'
import { voiceComplete } from '@/lib/content/ai'

export const metadata: Metadata = { title: 'Board · Content' }

export default async function ContentBoard({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireContext(['admin'])
  const { id } = await params
  if (!uuid.safeParse(id).success) notFound()
  const org = ctx.organization.id
  const [person, posts, members] = await Promise.all([loadPerson(org, id), loadPosts(org, { personId: id }), getMembers(org)])
  if (!person) notFound()
  const postIds = posts.map((p) => p.id)
  const [media, carousels] = await Promise.all([loadMedia(org, postIds), loadCarousels(org, postIds)])
  const names = nameMap(members)
  const team = members.filter((m) => m.status === 'active' && !m.removed).map((m) => ({ id: m.user_id, name: m.name }))
  const today = dateInZone(ctx.organization.timezone)
  const back = person.kind === 'client' ? '/content/clients' : '/content/inhouse'
  const ready = voiceComplete(person)

  return (
    <>
      <p className="mb-2 text-sm"><Link href={back} className="link">← {KIND_LABEL[person.kind]}</Link></p>
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="h2 break-words">{person.name}{person.role && <span className="font-normal text-ink-soft"> · {person.role}</span>}</h2>
          <p className="muted break-words">
            {person.posts_per_week} posts a week
            {person.writer_id && ` · Writer: ${names.get(person.writer_id) ?? '—'}`}
            {person.designer_id && ` · Designer: ${names.get(person.designer_id) ?? '—'}`}
            {person.linkedin_url && <>{' · '}<a href={person.linkedin_url} target="_blank" rel="noopener noreferrer" className="link">LinkedIn ↗</a></>}
          </p>
          {person.notes && <PlainText text={person.notes} className="mt-2 text-ink-soft" />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <IdeasButton personId={person.id} ready={ready} perWeek={person.posts_per_week} />
          <VoiceDialog person={person} trigger={ready ? 'Voice profile' : 'Set up voice'} triggerClass={ready ? 'btn-secondary' : 'btn-primary'} />
          <PostDialog personId={person.id} members={team} trigger="Add post" triggerClass="btn-secondary" />
          <PersonDialog person={person} kind={person.kind} members={team} trigger="Edit" triggerClass="btn-secondary" />
          <DeleteBin path={`/api/content/people/${person.id}`} label={`Delete ${person.name}`} title={`Delete ${person.name}?`}
            description="Removes them and all their posts from Content." />
        </div>
      </section>

      {!ready && (
        <p role="status" className="card mb-4 border-brand/40 bg-brand/5 text-sm">
          <b>Set up {person.name}’s voice</b> so the AI can write their posts and suggest ideas: how they sound, what they post about,
          and ideally a few of their past posts. Press <i>Set up voice</i> above.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        {STAGES.map((stage) => {
          const list = posts.filter((p) => p.stage === stage)
          return (
            <section key={stage} aria-label={STAGE_LABEL[stage]} className="rounded-xl border border-line bg-canvas/50 p-2">
              <h3 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">
                {STAGE_LABEL[stage]} <span className="tabular-nums text-ink-soft">{list.length}</span>
              </h3>
              <ul className="space-y-2">
                {list.map((p) => {
                  const late = p.stage !== 'posted' && p.due_date !== null && p.due_date < today
                  return (
                    <li key={p.id} className="space-y-2 rounded-lg border border-line bg-surface p-2.5 text-sm">
                      <p className="font-medium break-words">{p.topic}</p>
                      {p.angle && <p className="text-xs text-ink-soft break-words">{p.angle}</p>}
                      {p.draft && <p className="line-clamp-3 whitespace-pre-line rounded-md bg-canvas px-2 py-1.5 text-xs break-words">{p.draft}</p>}
                      <MediaStrip media={media.filter((m) => m.post_id === p.id)} />
                      <p className="flex flex-wrap gap-1.5 text-xs text-ink-soft">
                        {p.due_date && (late ? <Pill tone="danger">Due {formatDate(p.due_date)}</Pill> : <span>Due {formatDate(p.due_date)}</span>)}
                        {p.owner_id && <span>· {names.get(p.owner_id) ?? '—'}</span>}
                      </p>
                      {p.notes && <PlainText text={p.notes} className="line-clamp-3 text-ink-soft" />}
                      {(p.post_url || p.media_url) && (
                        <p className="flex flex-wrap gap-3 text-xs">
                          {p.post_url && <a href={p.post_url} target="_blank" rel="noopener noreferrer" className="link">Post ↗</a>}
                          {p.media_url && <a href={p.media_url} target="_blank" rel="noopener noreferrer" className="link">Media ↗</a>}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1">
                        <StageMover id={p.id} stage={p.stage} />
                        <DraftDialog post={p} ready={ready} personName={person.name} />
                        <ImageDialog postId={p.id} hasText={Boolean(p.draft)} />
                        <UploadImage orgId={org} postId={p.id} />
                        <CarouselDialog postId={p.id} topic={p.topic} person={{ name: person.name, role: person.role }} ready={ready}
                          carousel={carousels.get(p.id) ?? null} images={media.filter((m) => m.post_id === p.id)} />
                        <PostDialog post={p} personId={person.id} members={team} trigger="Edit" triggerClass="btn-ghost btn-sm" />
                        <DeleteBin path={`/api/content/posts/${p.id}`} label="Delete post" title="Delete this post?" description={p.topic} />
                      </div>
                    </li>
                  )
                })}
                {list.length === 0 && <li className="px-1 text-xs text-ink-soft">—</li>}
              </ul>
            </section>
          )
        })}
      </div>
    </>
  )
}
