// Brain: the interviewer that learns each person's stories, wins and opinions,
// and the story bank it builds. Every member trains their own.  Tags: BRAIN
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/ui/states'
import type { Entry } from '@/lib/brain/interview'
import { Interviewer } from './interviewer'

export const metadata: Metadata = { title: 'Brain' }

export default async function BrainPage() {
  const ctx = await requireContext()
  const supabase = await createClient()
  const { data } = await supabase.from('brain_entries').select('topic, question, answer')
    .eq('organization_id', ctx.organization.id).eq('user_id', ctx.userId).order('created_at', { ascending: false }).limit(200)
  const entries = (data ?? []) as Entry[]
  return (
    <main id="main">
      <PageHeader title="Brain" description="Answer a few questions a day. Corvus remembers your stories, wins and opinions, and every post draft uses them." />
      <Interviewer firstName={ctx.profile.full_name?.split(' ')[0] ?? ''} initial={entries} />
    </main>
  )
}
