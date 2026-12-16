// Permission-denied state (PRD §8).  Tags: UX-STATES
import Link from 'next/link'

export default function Forbidden() {
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="h1">You don&apos;t have access to this page</h1>
      <p className="muted mt-2">Your role doesn&apos;t include this area. If you think that&apos;s wrong, ask an admin.</p>
      <Link href="/" className="btn-primary mt-6">Go to my work</Link>
    </main>
  )
}
