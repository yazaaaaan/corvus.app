// Outreach tracker: the team's LinkedIn outreach IDs and their daily numbers.
// Everyone logs and views; admins manage IDs.  Tags: OUTREACH
import { requireContext } from '@/lib/auth/context'
import { PageHeader } from '@/components/ui/states'
import { OutreachTabs } from './tabs'

export default async function OutreachLayout({ children }: { children: React.ReactNode }) {
  await requireContext()
  return (
    <>
      <PageHeader title="Outreach tracker" description="Daily LinkedIn outreach for every ID: requests, accepts, replies and what needs attention." />
      <OutreachTabs />
      <div className="mt-5">{children}</div>
    </>
  )
}
