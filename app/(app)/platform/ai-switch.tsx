'use client'
// Tags: SEC-AUTHZ UX-CONFIRM
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'

export function AiSwitch({ id, name, enabled }: { id: string; name: string; enabled: boolean }) {
  return (
    <ActionDialog
      trigger={enabled ? 'On · turn off' : 'Off · approve'}
      triggerClass={enabled ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'}
      title={enabled ? `Turn AI off for ${name}?` : `Approve ${name} and turn AI on?`}
      description={enabled
        ? 'Scout, Content, Audit and images stop working for them. Everything else keeps working.'
        : 'They get Scout, Content, Audit and images, on your Gemini and Cloudflare keys.'}
      confirmLabel={enabled ? 'Turn AI off' : 'Approve'}
      confirmClass={enabled ? 'btn-danger' : 'btn-primary'}
      onConfirm={async () => {
        const res = await api(`/api/platform/companies/${id}`, 'PATCH', { ai_enabled: !enabled })
        if (!res.ok) return res.message
        toast(enabled ? 'AI turned off' : `${name} approved`)
        return null
      }}
    />
  )
}
