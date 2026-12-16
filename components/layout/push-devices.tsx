// Settings: which phones/computers receive your alerts, with "This device"
// and Remove. (If a device can't show an alert, the email fallback covers it.)
// Tags: FR-008
'use client'
import { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { currentEndpoint, deviceLabel, forgetPush, pushSupported, syncPush } from '@/lib/client/push'
import { IconAlert, IconMonitor } from '@/components/ui/icons'

type Device = { endpoint: string; device: string | null; created_at: string; last_seen_at: string }

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function PushDevices({ vapidKey }: { vapidKey: string | null }) {
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [mine, setMine] = useState<string | null>(null)
  const [computer, setComputer] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/push/subscriptions', { credentials: 'same-origin' }).catch(() => null)
    const json = res?.ok ? ((await res.json()) as { data: Device[] }) : null
    setDevices(json?.data ?? [])
    setMine(await currentEndpoint().catch(() => null))
  }, [])

  useEffect(() => {
    setComputer(!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
    void load()
  }, [load])

  if (devices === null) return null
  const registered = !!mine && devices.some((d) => d.endpoint === mine)
  const canRegister = !!vapidKey && pushSupported() && typeof Notification !== 'undefined' && Notification.permission === 'granted'

  return (
    <div className="mt-5 space-y-4 border-t border-line pt-4">
      <div>
        <h3 className="text-sm font-semibold">Devices that get your alerts</h3>
        <p className="hint">Turn on pop-ups on each phone and computer you use.</p>
      </div>

      {!registered && canRegister && (
        <div className="tone-warn flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm">
          <span className="flex items-center gap-2"><IconAlert className="size-4 shrink-0" />This {computer ? 'computer' : 'device'} isn’t receiving alerts yet.</span>
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={async () => { setBusy(true); await syncPush(vapidKey); await load(); setBusy(false); toast(`${deviceLabel()} will now get alerts`) }}>
            Register {deviceLabel()}
          </button>
        </div>
      )}

      {devices.length === 0 ? (
        <p className="muted">No devices yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {devices.map((d) => {
            const isThis = d.endpoint === mine
            return (
              <li key={d.endpoint} className="flex items-center gap-3 px-3 py-2.5">
                <IconMonitor className="size-4 shrink-0 text-ink-soft" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {d.device ?? 'Unnamed device'}
                    {isThis && <span className="ml-2 rounded-md bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-soft ring-1 ring-line">This device</span>}
                  </span>
                  <span className="block text-xs text-ink-soft">Last active {when(d.last_seen_at)}</span>
                </span>
                <button
                  type="button"
                  className="btn-ghost btn-sm hover:text-danger"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    if (isThis) await forgetPush()
                    else await api('/api/push/subscriptions', 'DELETE', { endpoint: d.endpoint })
                    await load()
                    setBusy(false)
                    toast(`${d.device ?? 'Device'} removed`)
                  }}
                >
                  Remove
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
