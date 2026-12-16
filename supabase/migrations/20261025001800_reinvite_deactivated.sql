-- Inviting someone who was deactivated (or removed) works: accepting the new
-- invitation brings their old membership back, active, with the new role.
-- Only people who are currently active on the team are refused.  Tags: FR-002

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
             where m.organization_id = p_organization_id and p.email = v_email and m.status = 'active') then
    perform app.fail('OT409', 'this person is already on the team');
  end if;
  -- Replace an older pending invitation for the same email.
  update public.invitations set revoked_at = now()
   where organization_id = p_organization_id and email = v_email and accepted_at is null and revoked_at is null;
  insert into public.invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, coalesce(p_role, 'member'), auth.uid()) returning * into i;
  perform app.audit(p_organization_id, 'member.invited', 'invitation', i.id, jsonb_build_object('email', v_email, 'role', i.role));
  return i;
end $$;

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
  if found and m.status = 'active' then
    perform app.fail('OT409', 'you are already on the team');
  elsif found then
    update public.memberships set removed_at = null, status = 'active', role = i.role where id = m.id returning * into m;
  else
    insert into public.memberships (organization_id, user_id, role) values (i.organization_id, auth.uid(), i.role) returning * into m;
  end if;
  update public.invitations set accepted_at = now() where id = i.id;
  perform app.audit(i.organization_id, 'member.joined', 'membership', m.id, jsonb_build_object('role', m.role));
  return m;
end $$;
