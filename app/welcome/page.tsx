// Public welcome page (signed-out visitors land here from /).
import type { Metadata } from 'next'
import { Landing } from '@/components/welcome/landing'

export const metadata: Metadata = { title: 'Corvus · Write it. Proof it. Ship it. Sell it.' }

export default function WelcomePage() {
  return <Landing />
}
