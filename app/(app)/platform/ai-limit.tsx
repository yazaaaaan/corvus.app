'use client'
// Platform: change a company's monthly AI actions (blank = no limit).  Tags: SEC-AUTHZ
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'

export function AiLimit({ id, name, limit }: { id: string; name: string; limit: number | null }) {
  return (
    <ActionDialog
      trigger="Change"
      triggerClass="btn-ghost btn-sm"
      title={`Monthly AI actions for ${name}`}
      description="How many AI actions they get each month on the shared key. Leave it empty for no limit. Their own Gemini key, if they add one, isn't limited."
      confirmLabel="Save limit"
      fields={[{ name: 'limit', label: 'AI actions a month', placeholder: 'No limit', defaultValue: limit === null ? '' : String(limit) }]}
      onConfirm={async (v) => {
        const raw = (v.limit ?? '').trim()
        const next = raw === '' ? null : Number(raw.replace(/[,\s]/g, ''))
        if (next !== null && (!Number.isInteger(next) || next < 0)) return 'Enter a whole number, or leave it empty for no limit.'
        const res = await api(`/api/platform/companies/${id}`, 'PATCH', { ai_monthly_limit: next })
        if (!res.ok) return res.message
        toast(next === null ? `${name}: no AI limit` : `${name}: ${next.toLocaleString()} AI actions a month`)
        return null
      }}
    />
  )
}
