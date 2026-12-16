// Admin: send the task's owner a reminder notification, with an optional note.
// Tags: FR-008 UX-CONFIRM
'use client'
import { ActionDialog } from '@/components/ui/action-dialog'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'

export function RemindButton({ taskId, title, owner }: { taskId: string; title: string; owner: string }) {
  return (
    <ActionDialog
      trigger="Remind"
      triggerClass="btn-secondary btn-sm"
      title={`Remind ${owner}?`}
      description={`They get a notification about “${title}”.`}
      confirmLabel="Send reminder"
      fields={[{ name: 'note', label: 'Note (optional)', type: 'textarea', placeholder: 'e.g. Please finish this before 5 pm' }]}
      onConfirm={async (v) => {
        const r = await api(`/api/tasks/${taskId}/remind`, 'POST', { note: v.note ?? '' })
        if (!r.ok) return r.message
        toast(`Reminder sent to ${owner}`)
        return null
      }}
    />
  )
}
