// Runs Calendly syncs: one company (Sync now, opening Meetings) or every
// linked company (the scheduler). Each company syncs with its own token, kept
// in Supabase Vault; companies linked before per-company tokens use the
// server's CALENDLY_TOKEN. Server-only: tokens never leave the server, and
// writes go through calendly_sync_meetings only.  Tags: MEETINGS SEC-SECRETS
import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { serverEnv } from '@/lib/server-env'
import { CalendlyError, fetchCalendly } from '@/lib/meetings/calendly'

export type SyncResult =
  | { ok: true; skipped?: string; rows?: number; new?: number; events?: number }
  | { ok: false; error: string }

type Linked = { organization_id: string; token: string | null; uses_server_token: boolean; last_synced_at: string | null }

async function linkedOrgs(): Promise<Linked[]> {
  const { data, error } = await createAdminClient().rpc('calendly_linked_orgs')
  if (error) throw new Error(error.message)
  return (data ?? []) as Linked[]
}

async function syncOne(org: Linked, minAgeMs: number): Promise<SyncResult> {
  const token = org.uses_server_token ? serverEnv().CALENDLY_TOKEN : org.token
  if (!token) return { ok: true, skipped: org.uses_server_token ? 'CALENDLY_TOKEN is not set' : 'Calendly token is missing; connect Calendly again in Settings' }
  if (minAgeMs && org.last_synced_at && Date.now() - new Date(org.last_synced_at).getTime() < minAgeMs) return { ok: true, skipped: 'fresh' }
  const db = createAdminClient()

  const { data: stored } = await db.from('meetings').select('calendly_event_uri, calendly_updated_at').eq('organization_id', org.organization_id)
    .gte('start_at', new Date(Date.now() - 31 * 86400_000).toISOString()).limit(10000)
    .returns<{ calendly_event_uri: string; calendly_updated_at: string | null }[]>()
  const known = new Map<string, string | null>((stored ?? []).map((m) => [m.calendly_event_uri, m.calendly_updated_at]))

  try {
    const r = await fetchCalendly(token, known)
    const { data, error } = await db.rpc('calendly_sync_meetings', {
      p_organization_id: org.organization_id, p_rows: r.rows, p_account_name: r.accountName, p_error: null,
    })
    if (error) throw new Error(error.message)
    const res = data as { rows: number; new: number }
    return { ok: true, rows: res.rows, new: res.new, events: r.events }
  } catch (e) {
    const message = e instanceof CalendlyError ? e.message : 'Calendly sync failed; will retry on the next sync.'
    // Never log the token; the message is ours.
    console.error('[calendly]', org.organization_id, message, e instanceof CalendlyError ? '' : (e as Error).message)
    await db.rpc('calendly_sync_meetings', { p_organization_id: org.organization_id, p_rows: [], p_account_name: '', p_error: message })
    return { ok: false, error: message }
  }
}

function ready(): SyncResult | null {
  return serverEnv().SUPABASE_SERVICE_ROLE_KEY ? null : { ok: true, skipped: 'service role key is not set' }
}

/** One company. @param minAgeMs skip if its last sync is newer than this (on-view refreshes). */
export async function syncCalendly(organizationId: string, { minAgeMs = 0 }: { minAgeMs?: number } = {}): Promise<SyncResult> {
  const notReady = ready()
  if (notReady) return notReady
  const org = (await linkedOrgs()).find((o) => o.organization_id === organizationId)
  if (!org) return { ok: true, skipped: 'Calendly is not connected yet' }
  return syncOne(org, minAgeMs)
}

/** Every linked company, one after another (the oldest sync first). */
export async function syncAllCalendly(): Promise<{ ok: boolean; companies: number; new: number; failed: number }> {
  if (ready()) return { ok: true, companies: 0, new: 0, failed: 0 }
  let added = 0, failed = 0
  const orgs = await linkedOrgs()
  for (const org of orgs) {
    const r = await syncOne(org, 0)
    if (r.ok) added += r.new ?? 0
    else failed++
  }
  return { ok: failed === 0, companies: orgs.length, new: added, failed }
}

/** Checks a pasted token with Calendly and returns the account name. */
export async function checkCalendlyToken(token: string): Promise<{ ok: true; accountName: string } | { ok: false; error: string }> {
  try {
    const r = await fetchCalendly(token, new Map(), Date.now(), { accountOnly: true })
    return { ok: true, accountName: r.accountName }
  } catch (e) {
    return { ok: false, error: e instanceof CalendlyError ? e.message : 'Couldn’t reach Calendly. Try again.' }
  }
}
