// Content: the LinkedIn content we make for our own team (In-house) and for
// clients, and each post's progress. Admins only for now.  Tags: CONTENT
import { requireContext } from '@/lib/auth/context'
import { PageHeader } from '@/components/ui/states'
import { ContentTabs } from './tabs'

export default async function ContentLayout({ children }: { children: React.ReactNode }) {
  await requireContext(['admin'])
  return (
    <>
      <PageHeader title="Content" description="LinkedIn content we make for our own team and for clients. Visible to admins only for now." />
      <ContentTabs />
      <div className="mt-5">{children}</div>
    </>
  )
}
