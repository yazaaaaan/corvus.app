// Audit: LinkedIn profile audits (score out of 100 + rewrites) and posts
// audits (what worked and what didn't), for our team and for prospects.
// Same access as Scout.  Tags: AUDIT
import { requireContext } from '@/lib/auth/context'
import { PageHeader } from '@/components/ui/states'
import { AuditTabs } from './tabs'

export default async function AuditLayout({ children }: { children: React.ReactNode }) {
  await requireContext(['admin', 'reviewer'])
  return (
    <>
      <PageHeader title="Audit" description="Score a LinkedIn profile and get copy-ready fixes, or find out which posts actually worked. For our team and for prospects." />
      <AuditTabs />
      <div className="mt-5">{children}</div>
    </>
  )
}
