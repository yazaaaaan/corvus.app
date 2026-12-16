// Shared input contracts (client forms + API). The database re-validates
// everything; these give fast, friendly feedback and reject junk early.
// Tags: SEC-INPUT FR-003 FR-005 FR-007 FR-011 FR-013 (PRD §15 Input safety)
import { z } from 'zod'
import { ASSIGNABLE_ROLES, PRIORITIES, TASK_STATUSES } from '@/lib/types'

export const uuid = z.uuid()
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v)
  }, 'Invalid date')
const text = (max: number) => z.string().trim().max(max)
const httpsUrl = z.url({ protocol: /^https$/, error: 'Must be an https:// link' }).max(2000)
const requestId = uuid.optional()

export const taskFields = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: text(10000).default(''),
  expected_output: text(4000).default(''),
  acceptance_criteria: text(4000).default(''),
  priority: z.enum(PRIORITIES).default('medium'),
  planned_date: isoDate,
  due_at: z.iso.datetime({ offset: true }).nullable().default(null),
})

export const createTaskSchema = taskFields.extend({
  assignee_id: uuid.nullable().default(null),
  request_id: requestId,
})

export const updateTaskSchema = taskFields.extend({ expected_version: z.number().int().positive() })

export const assignSchema = z.object({ assignee_id: uuid, request_id: requestId })
export const transitionSchema = z.object({ request_id: requestId })
export const submitSchema = z.object({
  note: text(5000).default(''),
  deliverable_url: httpsUrl.nullable().default(null),
  request_id: requestId,
})
export const approveSchema = z.object({ note: text(5000).default(''), request_id: requestId })
export const requestChangesSchema = z.object({
  feedback: z.string().trim().min(1, 'Feedback is required').max(5000),
  request_id: requestId,
})
export const reopenSchema = z.object({
  target: z.enum(['in_progress', 'changes_requested']),
  reason: z.string().trim().min(1, 'A reason is required').max(2000),
  request_id: requestId,
})
export const cancelSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required').max(2000),
  request_id: requestId,
})
export const carryForwardSchema = z.object({ new_date: isoDate, reason: text(2000).default('') })
export const commentSchema = z
  .object({
    body: z.string().trim().min(1, 'Write something').max(5000),
    kind: z.enum(['comment', 'progress', 'deliverable_link']).default('comment'),
    url: httpsUrl.nullable().default(null),
  })
  .refine((v) => v.kind !== 'deliverable_link' || v.url, { message: 'A link is required', path: ['url'] })

export const ALLOWED_ATTACHMENT_TYPES = [
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

export const attachmentSchema = z.object({
  storage_path: z
    .string()
    .max(512)
    .regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/, 'Invalid path')
    .refine((p) => !p.includes('..'), 'Invalid path'),
  filename: z.string().trim().min(1).max(255),
  content_type: z.enum(ALLOWED_ATTACHMENT_TYPES),
  size_bytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
})

// Docs library: shared files (bigger + legacy Office formats) and links.  Tags: SEC-FILES
export const ALLOWED_DOC_TYPES = [
  ...ALLOWED_ATTACHMENT_TYPES, 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
] as const
export const MAX_DOC_BYTES = 25 * 1024 * 1024
const docText = { title: z.string().trim().min(1, 'Give it a title').max(200), description: text(1000).default('') }
export const addDocSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), ...docText, url: httpsUrl }),
  z.object({
    kind: z.literal('file'), ...docText,
    storage_path: z.string().max(512).regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/, 'Invalid path').refine((p) => !p.includes('..'), 'Invalid path'),
    filename: z.string().trim().min(1).max(255),
    content_type: z.enum(ALLOWED_DOC_TYPES),
    size_bytes: z.number().int().positive().max(MAX_DOC_BYTES),
  }),
])

/** Strip path separators/control chars so the object key is predictable. */
export function safeFilename(name: string) {
  const cleaned = name
    .normalize('NFKC')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  return (cleaned || 'file').slice(-120)
}

export const taskFilterSchema = z.object({
  date: isoDate.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  assignee: uuid.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(25),
})

export const closeReportSchema = z.object({
  summary: text(10000).default(''),
  blockers: text(10000).default(''),
  notes: text(10000).default(''),
  carry_forward: z.array(z.object({ task_id: uuid, date: isoDate })).max(500).default([]),
})
export const reopenReportSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(2000) })

export const inviteSchema = z.object({
  email: z.email().max(320).transform((e) => e.toLowerCase()),
  role: z.enum(ASSIGNABLE_ROLES).default('member'),
})
export const joinDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']) })
export const memberUpdateSchema = z
  .object({ role: z.enum(ASSIGNABLE_ROLES).optional(), status: z.enum(['active', 'deactivated']).optional() })
  .refine((v) => v.role || v.status, 'Nothing to update')
export const orgSettingsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'Unknown timezone'),
})
export const profileSchema = z.object({ full_name: text(120), notify_email: z.boolean().optional() })
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(30),
})

/**
 * Password policy (enforced again by Supabase Auth's own minimum length).
 * 10+ chars; 72 max because bcrypt ignores bytes beyond 72.   Tags: SEC-AUTHN
 */
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(72, 'Use at most 72 characters')
  .refine((p) => p.trim().length === p.length, 'Remove spaces at the start or end')
  .refine((p) => new Set(p).size >= 5, 'Too repetitive — use a mix of characters')
  .refine((p) => !/^(password|qwerty|letmein|welcome|admin|atmors)/i.test(p), 'Too easy to guess')

/** Only allow same-site relative paths for post-login redirects (open-redirect guard). */
export function safeNextPath(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\r\n\t]/.test(next)) {
    return '/'
  }
  return next
}
// Browser PushSubscription.toJSON() (Web Push).  Tags: FR-008 SEC-SSRF
// The server POSTs to this URL, so only accept real browser push services
// (Chrome/Edge/Opera/Samsung → FCM, Firefox → Mozilla, Safari → Apple, legacy Edge → WNS).
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/
export const pushSubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/, hostname: PUSH_HOSTS }).max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  device: z.string().max(80).optional(),
})
export const pushEndpointSchema = z.object({ endpoint: z.string().max(1000) })
// Ask a teammate for help.  Tags: team help
export const askHelpSchema = z.object({
  helper_id: uuid,
  message: z.string().trim().min(1, 'Say what you need help with').max(2000),
  task_id: uuid.nullable().default(null),
  about: z.string().trim().max(200).optional(),
})
export const helpMessageSchema = z.object({ message: z.string().trim().min(1, 'Write a message').max(2000) })
export const helpReplySchema = z.object({ body: z.string().trim().min(1, 'Write a reply').max(2000) })
export const helpStatusSchema = z.object({ solved: z.boolean() })
export const remindTaskSchema = z.object({ note: text(500).default('') })
// Team meetings: a Meet/Zoom link, a time and who's invited.  Tags: FR-008
export const scheduleMeetingSchema = z.object({
  title: z.string().trim().min(1, 'Give the meeting a title').max(200),
  link: httpsUrl,
  starts_at: z.iso.datetime({ offset: true }),
  invitee_ids: z.array(uuid).min(1, 'Invite at least one person').max(200),
  notes: text(2000).default(''),
})
// Devices reporting which notifications they actually displayed.  Tags: FR-008
export const shownSchema = z.object({ ids: z.array(uuid).min(1).max(50) })
// Outreach tracker: LinkedIn IDs (admins) and daily numbers (everyone).  Tags: OUTREACH
const count = z.number().int('Whole numbers only').min(0).max(1000, 'Max 1000')
export const outreachIdSchema = z.object({
  id: uuid.nullable().default(null),
  person: z.string().trim().min(1, 'Add whose LinkedIn profile this is').max(120),
  profile_url: z.union([z.literal(''), httpsUrl]).default(''),
  login_email: text(320).default(''),
  password_location: text(200).default(''),
  market: z.string().trim().min(1).max(60),
  niche: z.string().trim().min(1).max(60),
  saved_search: text(200).default(''),
  daily_target: z.coerce.number().int('Whole numbers only').min(0).max(1000, 'Max 1000'),
  notes: text(2000).default(''),
})
export const outreachStatusSchema = z.object({ status: z.enum(['active', 'restricted', 'logged_out', 'banned', 'retired']) })
export const outreachLogSchema = z.object({
  outreach_id: uuid,
  date: isoDate,
  sent: count, accepted: count, messages: count, replies: count, positive: count, followups: count, comments: count,
  notes: text(500).default(''),
}).refine((v) => v.positive <= v.replies, { path: ['positive'], message: "Positive replies can't be more than replies received" })
// Leads: admin decisions on Yung's drafts. Yung ids are its own TEXT ids.  Tags: LEADS
const yungId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid id')
export const leadDecisionSchema = z.discriminatedUnion('action', [
  // "Approve all for this prospect" sends that prospect's drafts (a handful), never everything.
  z.object({ action: z.literal('approve'), ids: z.array(yungId).min(1).max(10) }),
  z.object({ action: z.literal('reject'), ids: z.array(yungId).min(1).max(10) }),
  z.object({
    action: z.literal('edit'),
    ids: z.array(yungId).length(1),
    subject: z.string().trim().max(300).default(''),
    body: z.string().trim().min(1, 'The email needs a body').max(20000),
  }),
])
// Meetings (Calendly): how a past meeting went; null clears it.  Tags: MEETINGS
/** Sync now (manual) or, with if_stale, the quiet refresh when Meetings opens. */
export const createCompanySchema = z.object({
  name: z.string().trim().min(1, 'Enter your company name').max(120),
  timezone: z.string().trim().min(1).max(64),
}).strict()
export const companyProfileSchema = z.object({
  tagline: z.string().trim().max(200, 'Keep the description under 200 characters'),
  knowledge: z.string().trim().max(8000, 'Keep the details under 8,000 characters'),
  booking_url: z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'The booking link must start with https://'),
}).strict()
export const calendlyConnectSchema = z.object({
  token: z.string().trim().min(20, 'Paste the whole Calendly token').max(2000).regex(/^\S+$/, 'The token has no spaces; paste it again'),
}).strict()
export const meetingSyncSchema = z.object({ if_stale: z.boolean().optional() }).strict()
export const meetingOutcomeSchema = z.object({ outcome: z.enum(['held', 'no_show']).nullable() })
// LinkedIn outreach (copy and paste).  Tags: LEADS
export const linkedinLeadSchema = z.object({
  id: uuid.nullable().default(null),
  name: z.string().trim().min(1, 'Name is required').max(120),
  profile_url: z.string().trim().min(1, 'Paste their LinkedIn profile link').max(500)
    .refine((v) => /^(https?:\/\/)?([a-z0-9-]+\.)?linkedin\.com\/\S+$/i.test(v), 'Paste their LinkedIn profile link (linkedin.com/in/…)'),
  company: text(200).default(''),
  headline: text(300).default(''),
  about: text(3000).default(''),
  recent_posts: text(6000).default(''),
  buying_signal: z.string().trim().min(1, 'Why are they a fit right now?').max(300),
  outreach_id: uuid.nullable().default(null),
  notes: text(1000).default(''),
  niche_id: uuid.nullable().default(null),
})
export const linkedinStepSchema = z.object({ step: z.enum(['request', 'unrequest', 'accept', 'unaccept', 'interested', 'not_interested', 'skip', 'restore']) })
export const linkedinBulkStepSchema = z.object({ step: z.enum(['request', 'accept']), ids: z.array(uuid).min(1, 'Pick at least one person').max(100) })
export const linkedinSendSchema = z.object({ body: z.string().trim().min(1, 'The message is empty').max(4000) })
export const linkedinDraftSchema = z.object({ draft: z.string().trim().min(1, 'The message is empty').max(2000) })
// "Paste from Sales Navigator": the copied page, then the people picked from it.
export const linkedinPasteReadSchema = z.object({ text: z.string().trim().min(200, 'That paste is too short to be a Sales Navigator page').max(50_000) })
export const linkedinPasteAddSchema = z.object({
  outreach_id: uuid.nullable().default(null),
  niche_id: uuid.nullable().default(null),
  leads: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    profile_url: z.string().trim().min(1).max(500),
    title: text(300).default(''),
    company: text(200).default(''),
    signal: text(300).default(''),
  })).min(1, 'Pick at least one person').max(25),
})
export const linkedinReplySchema = z.object({ reply: z.string().trim().min(1, 'Paste their reply').max(4000) })
export const linkedinNicheSchema = z.object({ name: z.string().trim().min(1, 'Name the niche').max(40) })
export const linkedinMoveSchema = z.object({ outreach_id: uuid.nullable(), ids: z.array(uuid).min(1, 'Pick at least one person').max(100) })
export const linkedinRetrySchema = z.object({ outreach_id: uuid, ids: z.array(uuid).min(1, 'Pick at least one person').max(100) })
// Content.  Tags: CONTENT
const linkedinOrEmpty = z.string().trim().max(500)
  .refine((v) => v === '' || /^(https?:\/\/)?([a-z0-9-]+\.)?linkedin\.com\/\S+$/i.test(v), 'Paste their LinkedIn profile link')
const httpsOrEmpty = z.string().trim().max(1000).refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Must start with https://')
export const contentPersonSchema = z.object({
  id: uuid.nullable().default(null),
  kind: z.enum(['inhouse', 'client']),
  name: z.string().trim().min(1, 'Name is required').max(120),
  linkedin_url: linkedinOrEmpty.default(''),
  role: text(200).default(''),
  posts_per_week: z.number().int().min(0).max(21),
  status: z.enum(['active', 'paused', 'ended']).default('active'),
  start_date: isoDate.nullable().default(null),
  writer_id: uuid.nullable().default(null),
  designer_id: uuid.nullable().default(null),
  notes: text(2000).default(''),
})
export const contentPostSchema = z.object({
  id: uuid.nullable().default(null),
  person_id: uuid,
  topic: z.string().trim().min(1, 'What is the post about?').max(300),
  stage: z.enum(['idea', 'writing', 'design', 'review', 'scheduled', 'posted']).default('idea'),
  due_date: isoDate.nullable().default(null),
  owner_id: uuid.nullable().default(null),
  notes: text(4000).default(''),
  post_url: httpsOrEmpty.default(''),
  media_url: httpsOrEmpty.default(''),
})
export const contentStageSchema = z.object({ stage: z.enum(['idea', 'writing', 'design', 'review', 'scheduled', 'posted']) })
export const contentVoiceSchema = z.object({
  voice: text(4000).default(''),
  pillars: text(2000).default(''),
  audience: text(1000).default(''),
  avoid: text(1000).default(''),
  sample_posts: text(15000).default(''),
})
/** Ask Gemini for a (re)draft; `instructions` is an optional note like "shorter, more personal". */
export const contentWriteSchema = z.object({ instructions: text(500).default('') })
export const contentDraftSchema = z.object({ draft: text(3000) })
export const contentIdeasSchema = z.object({ count: z.union([z.literal(3), z.literal(5), z.literal(10)]).default(5) })
export const contentVoiceDraftSchema = z.object({
  mode: z.enum(['posts', 'interview']),
  text: z.string().trim().min(80, 'Paste a bit more so there’s something to go on.').max(40_000, 'That’s too long; paste fewer posts.'),
})

// ------------------------------------------------------------------ audit ---
export const auditCreateSchema = z.object({
  kind: z.enum(['profile', 'posts']),
  whose: z.enum(['own', 'prospect']),
  name: z.string().trim().min(1, 'Whose LinkedIn is this? Add a name.').max(120),
  profile_url: z.string().trim().max(500).default(''),
  input: z.string().trim().min(40, 'Paste a bit more so there’s something to audit.').max(30_000, 'That’s too long: paste up to 30,000 characters.'),
  banner: z.enum(['custom', 'default', 'unsure']).default('unsure'),
  photo: z.enum(['good', 'weak', 'none', 'unsure']).default('unsure'),
  featured: z.enum(['yes', 'empty', 'unsure']).default('unsure'),
  followers: z.coerce.number().int().min(0).max(100_000_000).nullable().default(null),
})
