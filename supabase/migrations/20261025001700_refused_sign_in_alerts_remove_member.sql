-- 1) Admins get a notification (in-app, push, email) whenever someone who is
--    not on the team asks for a sign-in link: which email, and why it was
--    refused. At most one per email per hour. The "many emails in 15 minutes"
--    alert stays.                                               Tags: SEC-ABUSE
-- 2) Admins can remove a deactivated member from the Team list. The row is
--    kept (tasks and history still point at it) but hidden; inviting the same
--    email again brings it back.                                 Tags: FR-002

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused'));

drop function public.record_auth_link_attempt(text, text, text, text);
create function public.record_auth_link_attempt(p_ip_hash text, p_email_hash text, p_outcome text, p_email text default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_recent int; r record; v_email text := left(lower(p_email), 320);
begin
  insert into public.auth_link_attempts (ip_hash, email_hash, outcome, email)
  values (p_ip_hash, p_email_hash, p_outcome, case when p_outcome in ('denied', 'blocked') then v_email end);
  delete from public.auth_link_attempts where created_at < now() - interval '7 days';

  if p_outcome = 'denied' and v_email is not null then
    for r in select m.organization_id, m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
              where m.role = 'admin' and m.status = 'active' and p.is_active loop
      perform app.notify(r.organization_id, r.user_id, null, 'sign_in_refused',
        jsonb_build_object('title', v_email, 'email', v_email, 'reason', coalesce(p_reason, 'not_invited')),
        'refused:' || r.user_id || ':' || p_email_hash || ':' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24'));
    end loop;
  end if;

  if p_outcome in ('denied', 'blocked') then
    select count(distinct email_hash) into v_recent from public.auth_link_attempts
     where outcome in ('denied', 'blocked') and created_at > now() - interval '15 minutes';
    if v_recent >= 5 then
      for r in select m.organization_id, m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
                where m.role = 'admin' and m.status = 'active' and p.is_active loop
        perform app.notify(r.organization_id, r.user_id, null, 'security_alert',
          jsonb_build_object('title', v_recent || ' sign-in attempts from emails not on the team in 15 minutes'),
          'auth-probe:' || r.user_id || ':' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24'));
      end loop;
    end if;
  end if;
end $$;

revoke execute on function public.record_auth_link_attempt(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_auth_link_attempt(text, text, text, text, text) to service_role;

-- Removing deactivated members ------------------------------------------------
alter table public.memberships add column removed_at timestamptz;
alter table public.memberships add constraint memberships_removed_deactivated
  check (removed_at is null or status = 'deactivated');

create or replace function public.remove_member(p_organization_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_admin(p_organization_id);
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found or m.removed_at is not null then perform app.fail('OT404', 'member not found'); end if;
  if m.status <> 'deactivated' then perform app.fail('OT409', 'deactivate this member before removing them'); end if;
  update public.memberships set removed_at = now() where id = m.id;
  perform app.audit(p_organization_id, 'member.removed', 'membership', m.id, jsonb_build_object('user_id', p_user_id));
end $$;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.remove_member(uuid, uuid) to authenticated;

-- A removed member can be invited again ...
create or replace function public.invite_member(p_organization_id uuid, p_email text, p_role public.member_role default 'member')
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform app.require_admin(p_organization_id);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    perform app.fail('OT422', 'a valid email is required');
  end if;
  if exists (select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
             where m.organization_id = p_organization_id and p.email = v_email and m.removed_at is null) then
    perform app.fail('OT409', 'this person is already a member');
  end if;
  -- Replace an older pending invitation for the same email.
  update public.invitations set revoked_at = now()
   where organization_id = p_organization_id and email = v_email and accepted_at is null and revoked_at is null;
  insert into public.invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, coalesce(p_role, 'member'), auth.uid()) returning * into i;
  perform app.audit(p_organization_id, 'member.invited', 'invitation', i.id, jsonb_build_object('email', v_email, 'role', i.role));
  return i;
end $$;

-- ... and accepting brings their old membership back (same history).
create or replace function public.accept_invitation(p_invitation_id uuid) returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; m public.memberships; v_email text;
begin
  perform app.require_uid();
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  select * into i from public.invitations where id = p_invitation_id for update;
  if not found or v_email is null or i.email <> v_email then perform app.fail('OT404', 'invitation not found'); end if;
  if i.accepted_at is not null or i.revoked_at is not null then perform app.fail('OT409', 'invitation is no longer valid'); end if;
  if i.expires_at < now() then perform app.fail('OT409', 'invitation has expired'); end if;
  select * into m from public.memberships where organization_id = i.organization_id and user_id = auth.uid() for update;
  if found and m.removed_at is null then
    perform app.fail('OT409', 'membership already exists; ask an admin to reactivate it');
  elsif found then
    update public.memberships set removed_at = null, status = 'active', role = i.role where id = m.id returning * into m;
  else
    insert into public.memberships (organization_id, user_id, role) values (i.organization_id, auth.uid(), i.role) returning * into m;
  end if;
  update public.invitations set accepted_at = now() where id = i.id;
  perform app.audit(i.organization_id, 'member.joined', 'membership', m.id, jsonb_build_object('role', m.role));
  return m;
end $$;

-- Removed members can't be reactivated or re-roled from the hidden row.
create or replace function public.set_member_status(p_organization_id uuid, p_user_id uuid, p_status public.membership_status)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_admin(p_organization_id);
  if p_user_id = auth.uid() and p_status = 'deactivated' then perform app.fail('OT409', 'you cannot deactivate yourself'); end if;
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
