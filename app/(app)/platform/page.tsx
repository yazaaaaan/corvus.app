// Platform (Atmors only): every company on Corvus, and the switch
// that turns AI on for a company once it's approved.  Tags: SEC-AUTHZ
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/dates'
import { PageHeader } from '@/components/ui/states'
import { AiSwitch } from './ai-switch'
import { AiLimit } from './ai-limit'
import { PlanControl } from './plan-control'

const PLAN_NAME: Record<string, string> = { trial: 'Trial', starter: 'Starter', agency: 'Agency', comp: 'Complimentary', house: 'House', lapsed: 'Trial ended' }

export const metadata: Metadata = { title: 'Platform' }

type Company = { id: string; name: string; created_at: string; owner_email: string | null; owner_name: string | null; members: number; ai_enabled: boolean; created_via_signup: boolean
  ai_house: boolean; ai_monthly_limit: number | null; ai_used: number; ai_own_key: boolean
  plan: string; effective_plan: string; trial_ends_at: string | null; sub_status: string | null }

export default async function PlatformPage() {
  const ctx = await requireContext()
  const supabase = await createClient()
  if ((await supabase.rpc('is_platform_admin')).data !== true) notFound()
  const { data } = await supabase.rpc('platform_companies')
  const companies = (data ?? []) as Company[]
  const waiting = companies.filter((c) => !c.ai_enabled).length
  return (
    <>
      <PageHeader title="Platform" description={`${companies.length} ${companies.length === 1 ? 'company' : 'companies'}${waiting ? `, ${waiting} waiting for AI approval` : ''}.`} />
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="text-left text-ink-soft">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Company</th>
              <th className="px-4 py-2 font-medium">Owner</th>
              <th className="px-4 py-2 font-medium">People</th>
              <th className="px-4 py-2 font-medium">Joined</th>
              <th className="px-4 py-2 font-medium">Plan</th>
              <th className="px-4 py-2 font-medium">AI this month</th>
              <th className="px-4 py-2 font-medium">AI</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-4 py-3 font-medium">{c.name}{c.created_via_signup ? '' : <span className="muted"> · set up by Atmors</span>}</td>
                <td className="px-4 py-3">{c.owner_name || '—'}<div className="muted">{c.owner_email ?? 'no owner'}</div></td>
                <td className="px-4 py-3">{c.members}</td>
                <td className="px-4 py-3">{formatDateTime(c.created_at, ctx.organization.timezone)}</td>
                <td className="px-4 py-3">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span>{PLAN_NAME[c.effective_plan] ?? c.effective_plan}</span>
                    {c.effective_plan === 'trial' && c.trial_ends_at && <span className="muted">until {formatDateTime(c.trial_ends_at, ctx.organization.timezone)}</span>}
                    {c.sub_status && c.sub_status !== 'active' && <span className="muted">payment: {c.sub_status}</span>}
                    {c.effective_plan !== 'house' && <PlanControl id={c.id} name={c.name} plan={c.effective_plan} />}
                  </span>
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {c.ai_house ? <span className="muted">{c.ai_used.toLocaleString()} · house keys</span> : (
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span>{c.ai_used.toLocaleString()}{c.ai_monthly_limit !== null ? ` / ${c.ai_monthly_limit.toLocaleString()}` : ' · no limit'}</span>
                      {c.ai_own_key && <span className="muted">own key</span>}
                      <AiLimit id={c.id} name={c.name} limit={c.ai_monthly_limit} />
                    </span>
                  )}
                </td>
                <td className="px-4 py-3"><AiSwitch id={c.id} name={c.name} enabled={c.ai_enabled} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
