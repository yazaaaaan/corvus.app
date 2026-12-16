// Content (LinkedIn content we make for in-house people and clients): row
// types, stages and the week maths. Pure, so the browser can use it too.  Tags: CONTENT
export const STAGES = ['idea', 'writing', 'design', 'review', 'scheduled', 'posted'] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_LABEL: Record<Stage, string> = {
  idea: 'Idea', writing: 'Writing', design: 'Design', review: 'Review', scheduled: 'Scheduled', posted: 'Posted',
}
export const KINDS = ['inhouse', 'client'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_LABEL: Record<Kind, string> = { inhouse: 'In-house', client: 'Clients' }
export const PERSON_STATUSES = ['active', 'paused', 'ended'] as const
export type PersonStatus = (typeof PERSON_STATUSES)[number]

export type ContentPerson = {
  id: string; kind: Kind; name: string; linkedin_url: string; role: string; posts_per_week: number
  status: PersonStatus; start_date: string | null; writer_id: string | null; designer_id: string | null; notes: string
  voice: string; pillars: string; audience: string; avoid: string; sample_posts: string
}
export type ContentPost = {
  id: string; person_id: string; topic: string; stage: Stage; due_date: string | null; owner_id: string | null
  notes: string; post_url: string; media_url: string; posted_at: string | null; created_at: string
  draft: string; draft_source: 'ai' | 'manual' | null; angle: string
}

/** Monday..Sunday (YYYY-MM-DD) of the week that contains `date`. */
export function weekOf(date: string) {
  const d = new Date(`${date}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7 // Monday = 0
  const mon = new Date(d.getTime() - dow * 86_400_000)
  const sun = new Date(mon.getTime() + 6 * 86_400_000)
  return { from: mon.toISOString().slice(0, 10), to: sun.toISOString().slice(0, 10) }
}

/** Next / previous stage along the board. */
export function stepStage(s: Stage, dir: 1 | -1): Stage | null {
  const i = STAGES.indexOf(s) + dir
  return i >= 0 && i < STAGES.length ? STAGES[i]! : null
}

/** Free Cloudflare Workers AI models. They share 10,000 free neurons a day;
 *  "a day" is roughly how many 4:5 images that allowance buys with only that model. */
export const IMAGE_MODELS = [
  { id: 'cf-flux-2-klein', label: 'FLUX.2 Klein 4B', perDay: '~60 a day', note: 'Sharp and fast. Best everyday choice' },
  { id: 'cf-flux-2-klein-9b', label: 'FLUX.2 Klein 9B', perDay: '~7 a day', note: 'More detail than 4B' },
  { id: 'cf-phoenix', label: 'Leonardo Phoenix', perDay: '~3 a day', note: 'Follows the prompt closely, clear text' },
  { id: 'cf-lucid-origin', label: 'Leonardo Lucid Origin', perDay: '~2 a day', note: 'Best when the image has words in it' },
  { id: 'cf-flux-2-dev', label: 'FLUX.2 Dev', perDay: '~1 a day', note: 'Most realistic and detailed' },
  { id: 'cf-flux-1-schnell', label: 'Flux 1 Schnell', perDay: '~200 a day', note: 'Quick drafts, square only, lower quality' },
] as const
export type ImageModel = (typeof IMAGE_MODELS)[number]['id'] | 'flux-schnell-image' | 'gpt-image-2-text-to-image' | 'nano-banana-pro'
export const IMAGE_SHAPES = [
  { id: '1:1', label: 'Square 1:1' },
  { id: '4:5', label: 'Portrait 4:5', hint: 'takes the most room in the feed' },
  { id: '16:9', label: 'Landscape 16:9' },
] as const
export type ContentMedia = {
  id: string; post_id: string; model: ImageModel | 'upload'; aspect_ratio: '1:1' | '4:5' | '16:9' | 'original'; status: 'pending' | 'ready' | 'failed'
  storage_path: string | null; error: string | null; created_at: string
}
