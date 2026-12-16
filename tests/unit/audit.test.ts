// LinkedIn Audit: scoring is clamped to the rubric, post numbers are computed
// in code (not by Gemini), pasted tables are read, and the humanizer strips
// AI tells.  Tags: AUDIT
import { describe, expect, it } from 'vitest'
import { RUBRIC, buildFindingsPrompt, humanize, parsePostsTable, rankPosts, scoreProfile } from '@/lib/audit/audit'

describe('profile score', () => {
  it('has 12 items worth 100 points', () => {
    expect(RUBRIC).toHaveLength(12)
    expect(RUBRIC.reduce((s, r) => s + r.points, 0)).toBe(100)
  })
  it('clamps every score to its points, fills missing items with 0 and totals them', () => {
    const r = scoreProfile({ summary: '', items: [{ id: 'headline', score: 40, note: 'too good' }, { id: 'banner', score: -3, note: 'x' }, { id: 'photo', score: 4.6, note: 'ok' }] })
    expect(r.items).toHaveLength(12)
    expect(r.items.find((i) => i.id === 'headline')!.score).toBe(12)
    expect(r.items.find((i) => i.id === 'banner')!.score).toBe(0)
    expect(r.items.find((i) => i.id === 'photo')!.score).toBe(5)
    expect(r.items.find((i) => i.id === 'skills')!.note).toMatch(/not visible/i)
    expect(r.total).toBe(17)
  })
})

describe('posts', () => {
  it('reads a pasted spreadsheet table with LinkedIn-style headers and 1.2K numbers', () => {
    const rows = parsePostsTable('Post title\tPost publish date\tImpressions\tReactions\tComments\tReposts\n"I fired my best client"\t9/5/2026\t1.2K\t80\t40\t3\nTools list\t9/6/2026\t12,000\t60\t6\t1\nTotal\t\t0\t0\t0\t0')
    expect(rows).toEqual([
      { title: 'I fired my best client', date: '9/5/2026', format: '', impressions: 1200, reactions: 80, comments: 40, reposts: 3 },
      { title: 'Tools list', date: '9/6/2026', format: '', impressions: 12000, reactions: 60, comments: 6, reposts: 1 },
    ])
  })
  it('hands free text to Gemini instead (no header with impressions and reactions)', () => {
    expect(parsePostsTable('My post about hiring got 900 views and 40 comments\nAnother one did 12k views')).toBeNull()
  })
  it('computes engagement rate, comment ratio and reach multiple itself', () => {
    const [p] = rankPosts([{ title: 'A', date: '', format: '', impressions: 1000, reactions: 40, comments: 10, reposts: 0 }], 2000)
    expect(p!.engagement_rate).toBeCloseTo(0.05)
    expect(p!.comment_ratio).toBeCloseTo(0.25)
    expect(p!.reach_multiple).toBeCloseTo(0.5)
    expect(rankPosts([{ title: 'B', date: '', format: '', impressions: 10, reactions: 0, comments: 0, reposts: 0 }], null)[0]!.reach_multiple).toBeNull()
  })
  it('drops posts with no impressions and sorts the prompt table by engagement', () => {
    const posts = rankPosts([
      { title: 'low', date: '', format: '', impressions: 10_000, reactions: 10, comments: 0, reposts: 0 },
      { title: 'none', date: '', format: '', impressions: 0, reactions: 5, comments: 0, reposts: 0 },
      { title: 'high', date: '', format: '', impressions: 900, reactions: 30, comments: 40, reposts: 2 },
    ], null)
    expect(posts.map((p) => p.title)).toEqual(['low', 'high'])
    const prompt = buildFindingsPrompt('X', posts, null)
    expect(prompt.indexOf('"high"')).toBeLessThan(prompt.indexOf('"low"'))
  })
})

describe('humanizer', () => {
  it('removes em dashes, invisible characters and slop words', () => {
    const out = humanize('We leverage data​ — and delve into results.')
    expect(out).not.toMatch(/[—​]/)
    expect(out).not.toMatch(/leverage|delve/i)
    expect(out.startsWith('We use data')).toBe(true)
  })
  it('keeps "- " bullets and capitalises sentences', () => {
    expect(humanize('• grew revenue 3x\n• cut churn')).toBe('- Grew revenue 3x\n- Cut churn')
  })
})
