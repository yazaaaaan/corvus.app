'use client'
// Error state — never shows raw error details to the user.  Tags: UX-STATES SEC-ERRORS
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="card text-center">
      <h1 className="h2">Something went wrong loading this page.</h1>
      <p className="muted mt-1">Your data is safe. Try again, and contact an admin if it keeps happening.</p>
      <button className="btn-primary mt-4" onClick={reset}>Try again</button>
    </div>
  )
}
