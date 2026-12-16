// Team: members, roles, invitations, requests to join, deactivation (team owner's actions), and
// team meetings (admins schedule a Meet/Zoom call; invitees are notified).
// Tags: FR-002 FR-008 §3.2 (PRD §8 Team)
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers } from '@/lib/data/members'
import { formatDateTime } from '@/lib/dates'
import { PageHeader } from '@/components/ui/states'
import { CancelMeeting, InviteForm, JoinRequestControls, MemberControls, RevokeInvite, ScheduleMeeting } from './controls'
import { EmailLink } from '@/components/ui/email-link'
import { Linkify } from '@/components/ui/linkify'

export const metadata: Metadata = { title: 'Team' }

export default async function TeamPage() {
  const ctx = await requireContext()
  const isAdmin = ctx.role === 'admin'
  const supabase = await createClient()
  // The database decides who manages people (the team owner and any co-owners, if an owner is set).
  const { data: canManage } = isAdmin ? await supabase.rpc('can_manage_team', { p_organization_id: ctx.organization.id }) : { data: false }
  const manager = canManage === true
  // Atmors' workspace: only the owners are admins, so there are no roles to pick.
  const singleAdmin = ctx.organization.accepts_join_requests === true
  // RLS shows members only the meetings they're invited to; admins see all.
  // A meeting stays listed for 2 hours after it starts so late joiners find the link.
  const since = new Date(Date.now() - 2 * 3600_000).toISOString()
  const [members, { data: invites }, { data: meetings }, { data: requests }] = await Promise.all([
    getMembers(ctx.organization.id),
    manager
      ? supabase.from('invitations').select('id,email,role,expires_at').eq('organization_id', ctx.organization.id).is('accepted_at', null).is('revoked_at', null).order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as { id: string; email: string; role: string; expires_at: string }[] }),
    supabase.from('team_meetings').select('id,title,link,starts_at,notes,created_by,invitees:team_meeting_invitees(user_id)')
      .eq('organization_id', ctx.organization.id).is('cancelled_at', null).gte('starts_at', since).order('starts_at')
      .returns<{ id: string; title: string; link: string; starts_at: string; notes: string; created_by: string; invitees: { user_id: string }[] }[]>(),
    // RLS shows requests to the team owners only.
    manager && singleAdmin
      ? supabase.from('join_requests').select('id,email,full_name,note,created_at').eq('organization_id', ctx.organization.id).eq('status', 'pending').order('created_at', { ascending: false })
        .returns<{ id: string; email: string; full_name: string; note: string; created_at: string }[]>()
      : Promise.resolve({ data: [] as { id: string; email: string; full_name: string; note: string; created_at: string }[] }),
  ])
  const names = new Map(members.map((m) => [m.user_id, m.name]))
  const invitable = members.filter((m) => !m.removed && m.status === 'active' && m.user_id !== ctx.userId)
  const visible = members.filter((m) => !m.removed && (isAdmin || m.status === 'active'))

  return (
    <>
      <PageHeader title="Team" description={`${members.filter((m) => m.status === 'active').length} active members`}>
        {isAdmin && <ScheduleMeeting people={invitable.map((m) => ({ user_id: m.user_id, name: m.name }))} timeZone={ctx.organization.timezone} />}
      </PageHeader>
      {!!meetings?.length && (
        <section className="card mb-6" aria-labelledby="meetings-h">
          <h2 id="meetings-h" className="h2 mb-2">Upcoming team meetings</h2>
          <ul className="divide-y divide-line">
            {meetings.map((mt) => (
              <li key={mt.id} id={`m-${mt.id}`} className="scroll-mt-20 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{mt.title}</p>
                    <p className="text-sm">{formatDateTime(mt.starts_at, ctx.organization.timezone)} · by {names.get(mt.created_by) ?? 'an admin'}</p>
                    <p className="muted text-sm">Invited: {mt.invitees.map((i) => names.get(i.user_id) ?? 'Unknown').join(', ')}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a className="btn-primary min-h-10 md:min-h-8 px-3 py-1" href={mt.link} target="_blank" rel="noopener noreferrer nofollow">Join</a>
                    {isAdmin && <CancelMeeting id={mt.id} title={mt.title} />}
                  </div>
                </div>
                {mt.notes && <p className="mt-1 whitespace-pre-wrap text-sm"><Linkify text={mt.notes} /></p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {manager && singleAdmin && (
        <section id="requests" className="card mb-6 scroll-mt-20" aria-labelledby="requests-h">
          <h2 id="requests-h" className="h2 mb-1">Requests to join</h2>
          <p className="muted mb-2 text-sm">People who asked to join from the “Request access” page. Approving emails them a sign-in link and adds them as a member.</p>
          {requests?.length ? (
            <ul className="divide-y divide-line">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{r.full_name}</p>
                    <p className="text-sm"><EmailLink email={r.email} /> · asked {formatDateTime(r.created_at, ctx.organization.timezone)}</p>
                    {r.note && <p className="muted mt-1 whitespace-pre-wrap text-sm">“{r.note}”</p>}
                  </div>
                  <JoinRequestControls id={r.id} name={r.full_name} />
                </li>
              ))}
            </ul>
          ) : <p className="muted text-sm">No requests waiting.</p>}
        </section>
      )}
      {manager && (
        <section className="card mb-6" aria-labelledby="invite-h">
          <h2 id="invite-h" className="h2 mb-3">Invite someone</h2>
          <InviteForm memberOnly={singleAdmin} />
        </section>
      )}
      {isAdmin && !manager && <p className="muted mb-6 text-sm">Only the team owners can add or remove people.</p>}
      <section aria-label="Members">
      <ul className="card divide-y divide-line p-0 md:hidden">
        {visible.map((m) => (
          <li key={m.user_id} className="p-3">
            <p className="font-medium">{m.name}{m.user_id === ctx.userId && <span className="muted"> (you)</span>}</p>
            <p className="text-sm"><EmailLink email={m.email} /></p>
            <p className="mt-1 text-sm">
              <span className="capitalize">{m.role}</span> · {m.status === 'active' ? 'Active' : <span className="font-medium text-danger">Deactivated</span>}
            </p>
            {manager && m.user_id !== ctx.userId && <div className="mt-2 -ml-2"><MemberControls userId={m.user_id} role={m.role} status={m.status} name={m.name} canChangeRole={!singleAdmin} /></div>}
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-x-auto p-0 md:block">
        <table className="table">
          <thead>
            <tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th>{manager && <th scope="col"><span className="sr-only">Actions</span></th>}</tr>
          </thead>
          <tbody>
            {visible.map((m) => (
              <tr key={m.user_id}>
                <td>{m.name}{m.user_id === ctx.userId && <span className="muted"> (you)</span>}</td>
                <td><EmailLink email={m.email} /></td>
                <td className="capitalize">{m.role}</td>
                <td>{m.status === 'active' ? 'Active' : <span className="font-medium text-danger">Deactivated</span>}</td>
                {manager && (
                  <td>{m.user_id !== ctx.userId && <MemberControls userId={m.user_id} role={m.role} status={m.status} name={m.name} canChangeRole={!singleAdmin} />}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </section>
      {manager && !!invites?.length && (
        <section className="card mt-6" aria-labelledby="pending-inv-h">
          <h2 id="pending-inv-h" className="h2 mb-2">Pending invitations</h2>
          <ul className="divide-y divide-line text-sm">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{i.email} · <span className="capitalize">{i.role}</span> · expires {formatDateTime(i.expires_at, ctx.organization.timezone)}</span>
                <RevokeInvite id={i.id} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
