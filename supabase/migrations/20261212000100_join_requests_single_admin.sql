-- Public "request to join" + one admin.
--
-- 1. One workspace (Atmors, the first company that wasn't created through
--    self sign-up) accepts join requests. Anyone can ask from /signup; the
--    team owner approves (-> a member invitation + sign-in email) or rejects
--    on the Team page. New companies can no longer be created from /signup.
-- 2. That workspace can have co-owners (app.co_owners) with the same powers
--    as the team owner. Owners are the only admins: everyone else is a member,
--    and nobody can be invited or promoted to admin or reviewer.
-- 3. The owners become the only platform admins.
-- Tags: FR-001 FR-002 SEC-AUTHZ SEC-ABUSE

-- ========================================================= workspace ===
alter table public.organizations add column accepts_join_requests boolean not null default false;
create unique index organizations_one_join_workspace on public.organizations (accepts_join_requests) where accepts_join_requests;

update public.organizations set accepts_join_requests = true
 where id = (select id from public.organizations
              where not created_via_signup and owner_id is not null
              order by created_at limit 1);

-- Atmors' own workspace has no seat limit, so approvals never hit a plan cap.
update public.organizations set plan = 'house' where accepts_join_requests and plan <> 'house';

create or replace function app.join_workspace() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.organizations where accepts_join_requests
$$;

-- The workspace where only the owners may be admins.
create or replace function app.single_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select accepts_join_requests from public.organizations where id = p_org), false)
$$;

-- ===================================================== join requests ===
create table public.join_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  email            text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 320),
  full_name        text not null check (char_length(full_name) between 1 and 120),
  note             text not null default '' check (char_length(note) <= 500),
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  decided_by       uuid references public.profiles (user_id) on delete set null
);
create unique index join_requests_one_pending on public.join_requests (organization_id, email) where status = 'pending';
create index join_requests_org_status on public.join_requests (organization_id, status, created_at desc);

alter table public.join_requests enable row level security;
revoke all on public.join_requests from public, anon, authenticated;
grant select on public.join_requests to authenticated;
-- Only the person who manages the team sees who asked.
create policy join_requests_read on public.join_requests for select to authenticated
  using (app.is_team_manager(organization_id));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder',
  'task_reminder', 'review_waiting', 'lead_drafts_waiting', 'lead_reply_hot', 'meeting_booked',
  'join_requested'));

-- Service role only (the public /api/auth/signup route, after its rate limits).
-- Answers: 'requested' (new or already waiting), 'member' (already on the
-- team), 'invited' (has a pending invitation: sign in instead) or
-- 'unavailable' (no workspace takes requests). A request rejected in the last
-- 30 days quietly reads as 'requested' so it can't be used to nag the owner.
create or replace function public.record_join_request(p_email text, p_full_name text, p_note text default '')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_org   uuid := app.join_workspace();
  r       public.join_requests;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then perform app.fail('OT422', 'a valid email is required'); end if;
  if v_name = '' or char_length(v_name) > 120 then perform app.fail('OT422', 'your name is required'); end if;
  if v_org is null then return 'unavailable'; end if;
  if exists (select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
              where m.organization_id = v_org and p.email = v_email and m.status = 'active' and m.removed_at is null) then
    return 'member';
  end if;
  if exists (select 1 from public.invitations i where i.organization_id = v_org and i.email = v_email
                and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) then
    return 'invited';
  end if;
  if exists (select 1 from public.join_requests j where j.organization_id = v_org and j.email = v_email
                and (j.status = 'pending' or (j.status = 'rejected' and j.decided_at > now() - interval '30 days'))) then
    return 'requested';
  end if;
  insert into public.join_requests (organization_id, email, full_name, note)
  values (v_org, v_email, left(v_name, 120), left(btrim(coalesce(p_note, '')), 500))
  returning * into r;
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (v_org, null, 'member.join_requested', 'join_request', r.id, jsonb_build_object('email', v_email));
  perform app.notify(v_org, o, null, 'join_requested',
    jsonb_build_object('title', r.full_name || ' (' || r.email || ')', 'join_request_id', r.id),
    'join:' || r.id || ':' || o)
    from app.team_owners(v_org) o;
  return 'requested';
end $$;
revoke all on function public.record_join_request(text, text, text) from public, anon, authenticated;
grant execute on function public.record_join_request(text, text, text) to service_role;

-- Service role only: is this email waiting for approval? (login page message)
create or replace function public.join_request_pending(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.join_requests
                  where organization_id = app.join_workspace() and email = lower(btrim(coalesce(p_email, ''))) and status = 'pending')
$$;
revoke all on function public.join_request_pending(text) from public, anon, authenticated;
grant execute on function public.join_request_pending(text) to service_role;

-- Team owners: approve (-> member invitation) or reject a request.
create or replace function public.decide_join_request(p_request_id uuid, p_approve boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.join_requests; i public.invitations;
begin
  perform app.require_uid();
  if p_approve is null then perform app.fail('OT422', 'approve or reject'); end if;
  select * into r from public.join_requests where id = p_request_id for update;
  if not found or not app.is_team_manager(r.organization_id) then perform app.fail('OT404', 'request not found'); end if;
  if r.status <> 'pending' then perform app.fail('OT409', 'this request was already handled'); end if;
  if p_approve then
    select * into i from public.invite_member(r.organization_id, r.email, 'member');
  end if;
  update public.join_requests
     set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now(), decided_by = auth.uid()
   where id = r.id;
  perform app.audit(r.organization_id, case when p_approve then 'member.join_approved' else 'member.join_rejected' end,
    'join_request', r.id, jsonb_build_object('email', r.email));
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end,
                            'email', r.email, 'invitation_id', i.id);
end $$;
revoke execute on function public.decide_join_request(uuid, boolean) from public, anon;
grant execute on function public.decide_join_request(uuid, boolean) to authenticated;

-- ====================================================== single admin ===
create or replace function public.invite_member(p_organization_id uuid, p_email text, p_role public.member_role default 'member')
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform app.require_team_manager(p_organization_id);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    perform app.fail('OT422', 'a valid email is required');
  end if;
  if app.single_admin(p_organization_id) and coalesce(p_role, 'member') <> 'member' then
    perform app.fail('OT422', 'everyone joins as a member; only the team owners are admins');
  end if;
  if exists (select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
             where m.organization_id = p_organization_id and p.email = v_email and m.status = 'active') then
    perform app.fail('OT409', 'this person is already on the team');
  end if;
  update public.invitations set revoked_at = now()
   where organization_id = p_organization_id and email = v_email and accepted_at is null and revoked_at is null;
  insert into public.invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, coalesce(p_role, 'member'), auth.uid()) returning * into i;
  perform app.audit(p_organization_id, 'member.invited', 'invitation', i.id, jsonb_build_object('email', v_email, 'role', i.role));
  return i;
end $$;

create or replace function public.set_member_role(p_organization_id uuid, p_user_id uuid, p_role public.member_role)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; v_old public.member_role;
begin
  perform app.require_team_manager(p_organization_id);
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found then perform app.fail('OT404', 'member not found'); end if;
  if p_role is null then perform app.fail('OT422', 'role is required'); end if;
  if m.role = p_role then return m; end if;
  if app.is_team_owner(p_organization_id, p_user_id) then
    perform app.fail('OT409', 'a team owner stays an admin');
  end if;
  if app.single_admin(p_organization_id) and p_role <> 'member' then
    perform app.fail('OT422', 'only the team owners are admins; everyone else is a member');
  end if;
  if m.role = 'admin' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  v_old := m.role;
  update public.memberships set role = p_role where id = m.id returning * into m;
  perform app.audit(p_organization_id, 'member.role_changed', 'membership', m.id,
    jsonb_build_object('user_id', p_user_id, 'from', v_old, 'to', p_role));
  return m;
end $$;

-- Owners can't be switched off by each other (the one owner can't be anyway:
-- nobody else manages the team and you can't deactivate yourself).
create or replace function public.set_member_status(p_organization_id uuid, p_user_id uuid, p_status public.membership_status)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_team_manager(p_organization_id);
  if p_user_id = auth.uid() and p_status = 'deactivated' then perform app.fail('OT409', 'you cannot deactivate yourself'); end if;
  if p_status = 'deactivated' and app.is_team_owner(p_organization_id, p_user_id) then
    perform app.fail('OT409', 'a team owner cannot be deactivated');
  end if;
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id and removed_at is null for update;
  if not found then perform app.fail('OT404', 'member not found'); end if;
  if p_status is null then perform app.fail('OT422', 'status is required'); end if;
  if m.status = p_status then return m; end if;
  if p_status = 'deactivated' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  update public.memberships set status = p_status where id = m.id returning * into m;
  perform app.audit(p_organization_id, case when p_status = 'deactivated' then 'member.deactivated' else 'member.reactivated' end,
    'membership', m.id, jsonb_build_object('user_id', p_user_id));
  return m;
end $$;

-- Everyone but the owners becomes a member now (recorded in the audit log),
-- and pending invitations for higher roles become member invitations.
with changed as (
  update public.memberships m set role = 'member'
    from public.organizations o
   where o.id = m.organization_id and o.accepts_join_requests
     and not app.is_team_owner(o.id, m.user_id) and m.role <> 'member'
  returning m.id, m.organization_id, m.user_id
)
insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
select c.organization_id, null, 'member.role_changed', 'membership', c.id,
       jsonb_build_object('user_id', c.user_id, 'to', 'member', 'reason', 'single admin')
  from changed c;

update public.memberships m set role = 'admin'
  from public.organizations o
 where o.id = m.organization_id and o.accepts_join_requests and app.is_team_owner(o.id, m.user_id) and m.role <> 'admin';

update public.invitations i set role = 'member'
  from public.organizations o
 where o.id = i.organization_id and o.accepts_join_requests
   and i.role <> 'member' and i.accepted_at is null and i.revoked_at is null;

-- ==================================================== platform admin ===
-- The workspace owners are the only platform admins (only when an owner exists).
delete from app.platform_admins
 where exists (select 1 from public.organizations where accepts_join_requests and owner_id is not null);
insert into app.platform_admins (user_id)
select t from public.organizations o, app.team_owners(o.id) t
 where o.accepts_join_requests and o.owner_id is not null
on conflict do nothing;
