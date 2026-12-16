// Empty / error / notice states (PRD §8 "loading, empty, success, validation,
// permission-denied, and error states").  Tags: UX-STATES
import Link from 'next/link'

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: { href: string; label: string } }) {
  return (
    <div className="rounded-xl border border-line/70 bg-surface/60 px-6 py-7 text-center">
      <p className="text-sm font-medium text-ink-soft">{title}</p>
      {children && <div className="muted mt-1">{children}</div>}
      {action && (
        <Link href={action.href} className="btn-primary mt-4">
          {action.label}
        </Link>
      )}
    </div>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'success' | 'error' | 'warn'; children: React.ReactNode }) {
  const cls = {
    info: 'tone-info',
    success: 'tone-success',
    error: 'tone-danger',
    warn: 'tone-warn',
  }[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 text-sm ${cls}`}>
      {children}
    </div>
  )
}

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="h1">{title}</h1>
        {description && <p className="muted mt-1">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  )
}
