'use client'
// Platform: set a company's plan by hand — complimentary access for a beta
// agency, or a longer trial.  Tags: SEC-AUTHZ BILLING
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'

export function PlanControl({ id, name, plan }: { id: string; name: string; plan: string }) {
  return (
    <ActionDialog
      trigger="Change"
      triggerClass="btn-ghost btn-sm"
      title={`Plan for ${name}`}
      description="Complimentary gives Agency limits for free. A trial restarts from today. Paid plans normally come from checkout; set them here only to fix a mistake."
      confirmLabel="Save plan"
      fields={[
        { name: 'plan', label: 'Plan', type: 'select', defaultValue: plan === 'lapsed' ? 'trial' : plan, options: [
          { value: 'comp', label: 'Complimentary (free, Agency limits)' },
          { value: 'trial', label: 'Free trial' },
          { value: 'starter', label: 'Starter' },
          { value: 'agency', label: 'Agency' },
          { value: 'lapsed', label: 'Ended (no AI, no new invites)' },
        ] },
        { name: 'days', label: 'Trial length in days (trial only)', placeholder: '14' },
      ]}
      onConfirm={async (v) => {
        const days = (v.days ?? '').trim()
        const trialDays = days === '' ? null : Number(days)
        if (trialDays !== null && (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 365)) return 'Trial length must be 1 to 365 days.'
        const res = await api(`/api/platform/companies/${id}`, 'PATCH', { plan: v.plan, trial_days: trialDays })
        if (!res.ok) return res.message
        toast(`${name}: plan updated`)
        return null
      }}
    />
  )
}
