// Shown only for users in more than one organization.  Tags: SEC-AUTHZ (server validates choice)
'use client'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'

export function OrgSwitcher({ current, options, tone = 'plain' }: { current: string; options: { id: string; name: string }[]; tone?: 'plain' | 'pine' }) {
  const [refreshing, refresh] = useRefresh()
  if (options.length < 2) {
    return tone === 'pine'
      ? <p className="truncate rounded-lg bg-pine-hover px-2.5 py-1.5 text-[13px] font-medium text-white" title={options[0]?.name}>{options[0]?.name}</p>
      : <span className="font-medium">{options[0]?.name}</span>
  }
  return (
    <label className="flex items-center gap-1">
      <span className="sr-only">Organization</span>
      <select
        className={tone === 'pine' ? 'block w-full min-h-9 rounded-lg border-0 bg-pine-hover px-2.5 py-1.5 text-[13px] font-medium text-white focus:ring-2 focus:ring-mint focus:outline-none' : 'input min-h-10 md:min-h-8 py-1'}
        disabled={refreshing}
        aria-busy={refreshing}
        defaultValue={current}
        onChange={async (e) => {
          const r = await api('/api/org/select', 'POST', { organization_id: e.target.value })
          if (!r.ok) return toast(r.message, 'error')
          toast(`Switched to ${options.find((o) => o.id === e.target.value)?.name ?? 'organization'}`)
          refresh()
        }}
      >
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  )
}
