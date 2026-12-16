-- One team owner manages people: only the owner (an active admin signed in with
-- the owner email) can invite, revoke invitations, change roles, deactivate,
-- reactivate or remove members. Other admins keep every other admin power
-- (reviews, closing days). With no owner set, any admin manages the team.
-- The owner is invited as admin wherever they aren't on the team yet, and
-- promoted to admin wherever they are.  Tags: FR-002 SEC-AUTHZ

create table app.team_owner (
  id    boolean primary key default true check (id),
  email text check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
insert into app.team_owner (email) values ('yatharth@atmors.com');

create or replace function app.owner_email() returns text
language sql stable security definer set search_path = '' as $$
  select email from app.team_owner where id
$$;

create or replace function app.is_team_manager(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) = 'admin', false)
     and (app.owner_email() is null
          or exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
                       and lower(u.email) = app.owner_email()))
$$;

create or replace function app.require_team_manager(p_org uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_admin(p_org);
  if not app.is_team_manager(p_org) then
    perform app.fail('OT403', 'only the team owner can add or remove people');
  end if;
end $$;

-- For the UI: may the caller manage people in this organization?
create or replace function public.can_manage_team(p_organization_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_team_manager(p_organization_id)
$$;
revoke execute on function public.can_manage_team(uuid) from public, anon;
grant execute on function public.can_manage_team(uuid) to authenticated;

create or replace function public.invite_member(p_organization_id uuid, p_email text, p_role public.member_role default 'member')
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform app.require_team_manager(p_organization_id);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    perform app.fail('OT422', 'a valid email is required');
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

create or replace function public.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.invitations;
begin
  perform app.require_uid();
  select * into i from public.invitations where id = p_invitation_id for update;
  if not found or not app.is_admin(i.organization_id) then perform app.fail('OT404', 'invitation not found'); end if;
  perform app.require_team_manager(i.organization_id);
  if i.accepted_at is not null or i.revoked_at is not null then perform app.fail('OT409', 'invitation is no longer pending'); end if;
  update public.invitations set revoked_at = now() where id = i.id;
  perform app.audit(i.organization_id, 'member.invitation_revoked', 'invitation', i.id, jsonb_build_object('email', i.email));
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
  if p_user_id = auth.uid() and app.owner_email() is not null then
    perform app.fail('OT409', 'the team owner stays an admin');
  end if;
  if m.role = 'admin' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  v_old := m.role;
  update public.memberships set role = p_role where id = m.id returning * into m;
  perform app.audit(p_organization_id, 'member.role_changed', 'membership', m.id,
    jsonb_build_object('user_id', p_user_id, 'from', v_old, 'to', p_role));
  return m;
end $$;

create or replace function public.set_member_status(p_organization_id uuid, p_user_id uuid, p_status public.membership_status)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_team_manager(p_organization_id);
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

create or replace function public.remove_member(p_organization_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_team_manager(p_organization_id);
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found or m.removed_at is not null then perform app.fail('OT404', 'member not found'); end if;
  if m.status <> 'deactivated' then perform app.fail('OT409', 'deactivate this member before removing them'); end if;
  update public.memberships set removed_at = now() where id = m.id;
  perform app.audit(p_organization_id, 'member.removed', 'membership', m.id, jsonb_build_object('user_id', p_user_id));
end $$;

-- Make sure the owner can get in: admin where they're already active,
-- otherwise a pending admin invitation (sign in from the login page to accept).
update public.memberships m set role = 'admin'
  from public.profiles p
 where p.user_id = m.user_id and p.email = app.owner_email() and m.status = 'active' and m.role <> 'admin';

insert into public.invitations (organization_id, email, role, invited_by)
select o.id, app.owner_email(), 'admin',
       (select m.user_id from public.memberships m
         where m.organization_id = o.id and m.role = 'admin' and m.status = 'active' order by m.created_at limit 1)
  from public.organizations o
 where app.owner_email() is not null
   and exists (select 1 from public.memberships m where m.organization_id = o.id and m.role = 'admin' and m.status = 'active')
   and not exists (select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
                    where m.organization_id = o.id and p.email = app.owner_email() and m.status = 'active')
   and not exists (select 1 from public.invitations i
                    where i.organization_id = o.id and i.email = app.owner_email() and i.accepted_at is null and i.revoked_at is null);
