// Role-based landing.  Tags: UX-NEXT-ACTION
import { redirect } from 'next/navigation'
import { requireContext, canReview } from '@/lib/auth/context'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const ctx = await requireContext()
  redirect(canReview(ctx.role) ? '/dashboard' : '/my-work')
}
