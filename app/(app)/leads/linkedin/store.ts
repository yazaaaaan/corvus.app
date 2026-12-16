'use client'
// Scout's on-screen copy of the prospects, shared by the board and its
// buttons. Single-person actions put the row the database sent back in place
// of the old one instead of re-rendering the whole page on the server.
// Tags: LEADS UX-STATES
import { createContext, useContext } from 'react'
import type { LinkedinLead, ThreadMessage } from '@/lib/linkedin/message'

export type ScoutStore = {
  /** Put the database's copy of a prospect on screen (adds it if new). */
  apply: (lead: LinkedinLead) => void
  addMessage: (m: ThreadMessage) => void
  /** "Undo last DM": the newest message of this prospect is gone. */
  dropLastMessage: (leadId: string) => void
  remove: (leadId: string) => void
}

export const ScoutContext = createContext<ScoutStore | null>(null)
/** Null outside the board: callers then reload the page as before. */
export const useScout = () => useContext(ScoutContext)

/** Is this API answer a whole prospect row (what the single-person RPCs return)? */
export const isLeadRow = (d: unknown): d is LinkedinLead =>
  !!d && typeof d === 'object' && typeof (d as LinkedinLead).id === 'string' && typeof (d as LinkedinLead).status === 'string' && 'organization_id' in d
