-- Outreach IDs: "not logged in" is an account problem too (the LinkedIn session
-- was lost and nobody can use the ID until someone logs back in). Paused like
-- restricted until an admin reactivates it.  Tags: OUTREACH

alter table public.outreach_ids drop constraint outreach_ids_status_check;
alter table public.outreach_ids add constraint outreach_ids_status_check
  check (status in ('active', 'restricted', 'logged_out', 'banned', 'retired'));

create or replace function public.set_outreach_status(p_id uuid, p_status text) returns public.outreach_ids
language plpgsql security definer set search_path = '' as $$
declare r public.outreach_ids;
begin
  perform app.require_uid();
  select * into r from public.outreach_ids where id = p_id for update;
  if not found or not app.is_member(r.organization_id) then perform app.fail('OT404', 'ID not found'); end if;
  perform app.require_admin(r.organization_id);
  if p_status is null or p_status not in ('active', 'restricted', 'logged_out', 'banned', 'retired') then
    perform app.fail('OT422', 'unknown status');
  end if;
  if r.status = p_status then return r; end if;
  update public.outreach_ids set status = p_status, status_since = app.org_today(r.organization_id), updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, 'outreach_id.status', 'outreach_id', r.id, jsonb_build_object('code', r.code, 'status', p_status));
  return r;
end $$;
