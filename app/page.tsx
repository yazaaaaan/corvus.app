// Signed-in landing: everyone starts on Home (signed-out visitors get /welcome from proxy.ts).
import { redirect } from 'next/navigation'
import { requireContext } from '@/lib/auth/context'

export const dynamic = 'force-dynamic'

export default async function Home() {
  await requireContext()
  redirect('/home')
}
