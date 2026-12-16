// Leads: two channels. Yung (the cold-email agent on the founder's laptop)
// and Scout (LinkedIn notes Gemini drafts and a person sends by hand). Each
// button shows how much is waiting on you. Admins and reviewers only.  Tags: LEADS
import { requireContext } from '@/lib/auth/context'
import { yungConnected, yungWaiting } from '@/lib/leads/load'
import { linkedinWaiting } from '@/lib/linkedin/load'
import { PageHeader } from '@/components/ui/states'
import { ChannelSwitch } from './channels'

export default async function LeadsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const [hasYung, yung, scout] = await Promise.all([yungConnected(org), yungWaiting(org), linkedinWaiting(org)])
  return (
    <>
      <PageHeader title="Leads" description={hasYung
        ? 'Yung sends cold emails. Scout writes LinkedIn notes that you send by hand.'
        : 'Scout finds what to say to each prospect on LinkedIn; you send it by hand.'} />
      {hasYung && <ChannelSwitch yung={yung} scout={scout.firstDms + scout.replies} />}
      <div className="mt-5">{children}</div>
    </>
  )
}
