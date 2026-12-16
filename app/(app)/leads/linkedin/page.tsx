// Scout (LinkedIn, DM flow): paste prospects from Sales Navigator, send them
// blank connection requests, mark who accepts; Scout writes the first DM and
// then each reply from the whole conversation. People send everything by hand;
// OPS never logs in to or sends from LinkedIn. Profile text and their replies
// are untrusted and shown as plain text only.
// The server loads everything once; the board (board.tsx) filters and updates
// it in the browser.  Tags: LEADS SEC-XSS UX-RESPONSIVE
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadLinkedinLeads, loadNiches, loadThreads } from '@/lib/linkedin/load'
import { loadIds } from '@/lib/outreach/load'
import { geminiReady } from '@/lib/linkedin/ai'
import { ScoutBoard } from './board'

export const metadata: Metadata = { title: 'Scout · LinkedIn' }

export default async function LinkedinPage() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const [leads, ids, niches] = await Promise.all([loadLinkedinLeads(org), loadIds(org), loadNiches(org)])
  // Conversations of everyone past the request stage (newest prospects first).
  const threads = await loadThreads(org, leads.filter((l) => !['new', 'requested', 'skipped'].includes(l.status)).map((l) => l.id))
  return (
    <ScoutBoard
      leads={leads}
      threads={[...threads.values()].flat()}
      // Only what the board shows: never the IDs' login details.
      ids={ids.map((i) => ({ id: i.id, code: i.code, person: i.person, status: i.status }))}
      niches={niches}
      isAdmin={ctx.role === 'admin'}
      ready={geminiReady()}
      timezone={ctx.organization.timezone}
      now={Date.now()}
    />
  )
}
