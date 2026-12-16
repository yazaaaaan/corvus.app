// Not-found state. Also what users see for records outside their scope, so
// existence of other orgs' data is never revealed.  Tags: UX-STATES SEC-AUTHZ
import Link from 'next/link'

export default function NotFound() {
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="h1">Not found</h1>
      <p className="muted mt-2">This item doesn&apos;t exist or you don&apos;t have access to it.</p>
      <Link href="/" className="btn-primary mt-6">Back to work</Link>
    </main>
  )
}
