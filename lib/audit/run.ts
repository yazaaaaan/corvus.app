// LinkedIn Audit: the Gemini calls. Server only. Each step fits one request
// (AppSail cuts requests off at 30 s), so an audit runs in two: score or read
// first, then fixes or findings. Audits are low priority: they never take
// Gemini capacity or free quota from Scout.  Tags: AUDIT SEC-SECRETS SEC-ERRORS
import 'server-only'
import { z } from 'zod'
import { ask, type AiRoute } from '@/lib/linkedin/ai'
import { withCompany, type Company } from '@/lib/company/profile'
import {
  AUDIT_MODELS, PostsFindingsOutput, PostsReadOutput, ProfileFixOutput, ProfileScoreOutput, POSTS_FINDINGS_PROMPT, POSTS_READ_PROMPT,
  PROFILE_FIX_PROMPT, PROFILE_SCORE_PROMPT, buildFindingsPrompt, buildFixPrompt, buildProfilePrompt, cleanAi, humanize, parsePostsTable,
  rankPosts, scoreProfile, type PostRow, type PostsResult, type ProfileResult, type RankedPost, type ScoredItem, type Visuals,
} from '@/lib/audit/audit'

type Fail = { ok: false; status: number; message: string }
const schemaOf = (s: z.ZodType) => { const { $schema: _x, ...rest } = z.toJSONSchema(s) as Record<string, unknown>; return rest }

async function askJson<S extends z.ZodType>(model: string, system: string, user: string, schema: S, opts: { maxTokens: number; thinking: 'low' | 'minimal'; topModelsOnly?: boolean; route?: AiRoute }): Promise<{ ok: true; data: z.infer<S> } | Fail> {
  const res = await ask(model, system, [{ role: 'user', text: user }], { route: opts.route, json: schemaOf(schema), maxTokens: opts.maxTokens, timeoutMs: 25_000, priority: 'low', thinking: opts.thinking, topModelsOnly: opts.topModelsOnly, hedgeMs: 6_000 })
  if (!res.ok) return res
  let parsed: unknown
  try { parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = null }
  const out = schema.safeParse(parsed)
  if (!out.success) return { ok: false, status: 422, message: 'Gemini’s answer didn’t come back in the right shape. Try again.' }
  return { ok: true, data: out.data }
}

/** Step 1 of a profile audit: the 12-part score. */
export async function scoreProfileAudit(name: string, profile: string, visuals: Visuals, company: Company): Promise<{ ok: true; result: ProfileResult } | Fail> {
  const r = await askJson(AUDIT_MODELS.judge.id, withCompany(PROFILE_SCORE_PROMPT, company), buildProfilePrompt(name, profile, visuals), ProfileScoreOutput, { maxTokens: 4000, thinking: 'low', topModelsOnly: true, route: company.ai?.route })
  if (!r.ok) return r
  return { ok: true, result: { ...scoreProfile(r.data), summary: cleanAi(r.data.summary, 500) } }
}

/** Step 2: copy-ready rewrites, humanized. */
export async function fixProfileAudit(name: string, profile: string, items: ScoredItem[], company: Company): Promise<{ ok: true; fixes: NonNullable<ProfileResult['fixes']> } | Fail> {
  const r = await askJson(AUDIT_MODELS.judge.id, withCompany(PROFILE_FIX_PROMPT, company), buildFixPrompt(name, profile, items), ProfileFixOutput, { maxTokens: 6000, thinking: 'low', topModelsOnly: true, route: company.ai?.route })
  if (!r.ok) return r
  const f = r.data
  const total = items.reduce((s, i) => s + i.score, 0)
  return {
    ok: true,
    fixes: {
      headlines: f.headlines.map((h) => cleanAi(h, 220)).filter(Boolean),
      about_open: humanize(f.about_open).slice(0, 400),
      about_body: humanize(f.about_body).slice(0, 2600),
      current_role: humanize(f.current_role).slice(0, 2000),
      featured: f.featured.map((x) => cleanAi(x, 200)).filter(Boolean),
      banner: cleanAi(f.banner, 200),
      new_total: Math.max(total, Math.min(100, Math.round(f.new_total))),
      remaining: cleanAi(f.remaining, 400),
    },
  }
}

/** Step 1 of a posts audit: read the pasted analytics (a table is read in code; anything else by Gemini) and compute the numbers. */
export async function readPostsAudit(text: string, followers: number | null, company: Company): Promise<{ ok: true; result: PostsResult } | Fail> {
  let rows: PostRow[] | null = parsePostsTable(text)
  if (!rows) {
    const r = await askJson(AUDIT_MODELS.reader.id, POSTS_READ_PROMPT, `<pasted>\n${text.replace(/<\/?\s*pasted\b[^>]*>/gi, '')}\n</pasted>`, PostsReadOutput, { maxTokens: 12000, thinking: 'minimal', route: company.ai?.route })
    if (!r.ok) return r
    rows = r.data.posts
  }
  const posts = rankPosts(rows, followers)
  if (posts.length === 0) return { ok: false, status: 422, message: 'Couldn’t find any posts with impressions in what you pasted. Paste the analytics table, or each post with its numbers.' }
  return { ok: true, result: { followers, posts } }
}

/** Step 2: what separates the best posts from the worst. */
export async function findingsPostsAudit(name: string, posts: RankedPost[], followers: number | null, company: Company): Promise<{ ok: true; findings: NonNullable<PostsResult['findings']> } | Fail> {
  const r = await askJson(AUDIT_MODELS.judge.id, withCompany(POSTS_FINDINGS_PROMPT, company), buildFindingsPrompt(name, posts, followers), PostsFindingsOutput, { maxTokens: 4000, thinking: 'low', topModelsOnly: true, route: company.ai?.route })
  if (!r.ok) return r
  return {
    ok: true,
    findings: {
      findings: r.data.findings.map((f) => ({ claim: cleanAi(f.claim, 300), evidence: cleanAi(f.evidence, 500), confidence: f.confidence })),
      stop: cleanAi(r.data.stop, 300),
      do_more: cleanAi(r.data.do_more, 300),
      caveat: cleanAi(r.data.caveat, 300),
    },
  }
}
