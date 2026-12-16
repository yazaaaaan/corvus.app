// Accessible confirmation dialog for consequential actions (cancel, reopen,
// close day...) built on native <dialog> (focus trap + Esc for free).
// Tags: UX-CONFIRM (PRD §8 "Confirm destructive or consequential actions")
'use client'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'

type Field = { name: string; label: string; type?: 'textarea' | 'url' | 'date' | 'select'; required?: boolean; options?: { value: string; label: string }[]; placeholder?: string; defaultValue?: string }

export function ActionDialog({
  trigger,
  triggerLabel,
  triggerClass = 'btn-secondary',
  title,
  description,
  confirmLabel,
  confirmClass = 'btn-primary',
  fields = [],
  onConfirm,
  refresh = true,
}: {
  trigger: React.ReactNode
  /** Accessible name when the trigger is only an icon. */
  triggerLabel?: string
  triggerClass?: string
  title: string
  description?: string
  confirmLabel: string
  confirmClass?: string
  fields?: Field[]
  /** Return an error message to show, or null on success. */
  onConfirm: (values: Record<string, string>) => Promise<string | null>
  /** Re-fetch the page after success and close once the new data shows (default). */
  refresh?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // After a successful action the page re-fetches its data. The dialog stays
  // open ("Working…") until the new data is on screen, so the page never shows
  // the old state as if nothing happened.
  const [refreshing, startRefresh] = useTransition()
  const router = useRouter()
  const working = busy || refreshing
  const closeWhenDone = useRef(false)
  useEffect(() => {
    if (!refreshing && closeWhenDone.current) { closeWhenDone.current = false; ref.current?.close() }
  }, [refreshing])

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (working) return
    setBusy(true)
    setError(null)
    const values = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>
    const err = await onConfirm(values)
    setBusy(false)
    if (err) return setError(err)
    if (refresh) {
      closeWhenDone.current = true
      startRefresh(() => router.refresh())
    } else ref.current?.close()
  }

  return (
    <>
      <button type="button" className={triggerClass} aria-label={triggerLabel} title={triggerLabel} onClick={() => { setError(null); ref.current?.showModal() }}>
        {trigger}
      </button>
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="sheet">
        <form onSubmit={submit} className="space-y-4 p-5">
          <h2 id={`${id}-t`} className="h2">{title}</h2>
          {description && <p className="muted">{description}</p>}
          {fields.map((f) => (
            <div key={f.name}>
              <label htmlFor={`${id}-${f.name}`} className="label">
                {f.label}{f.required && <span className="text-danger"> *</span>}
              </label>
              {f.type === 'textarea' ? (
                <textarea id={`${id}-${f.name}`} name={f.name} required={f.required} rows={4} maxLength={5000} className="input" placeholder={f.placeholder} defaultValue={f.defaultValue} />
              ) : f.type === 'select' ? (
                <select id={`${id}-${f.name}`} name={f.name} required={f.required} className="input" defaultValue={f.defaultValue}>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input id={`${id}-${f.name}`} name={f.name} type={f.type ?? 'text'} required={f.required} className="input" placeholder={f.placeholder} defaultValue={f.defaultValue} maxLength={2000} />
              )}
            </div>
          ))}
          {error && <p role="alert" className="field-error text-sm">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className={confirmClass} disabled={working} aria-busy={working}>
              {working ? 'Working…' : confirmLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
