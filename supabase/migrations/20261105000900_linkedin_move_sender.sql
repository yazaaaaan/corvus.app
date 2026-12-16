-- Scout: move a prospect to another sending ID (or none). Only before the
-- connection request is sent, so Outreach numbers always stay with the ID that
-- actually sent.  Tags: LEADS SEC-AUTHZ SEC-INPUT
create or replace function public.set_linkedin_sender(p_id uuid, p_outreach_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  if not (r.status = 'new' or (r.status = 'skipped' and coalesce(r.prev_status, 'new') = 'new')) then
    perform app.fail('OT409', 'the request was already sent from its ID');
  end if;
  if p_outreach_id is not null and not exists (
    select 1 from public.outreach_ids i where i.id = p_outreach_id and i.organization_id = r.organization_id) then
    perform app.fail('OT422', 'unknown sending ID');
  end if;
  update public.linkedin_leads set outreach_id = p_outreach_id, updated_at = now() where id = r.id returning * into r;
  return r;
end $$;
revoke execute on function public.set_linkedin_sender(uuid, uuid) from public, anon, authenticated;
grant execute on function public.set_linkedin_sender(uuid, uuid) to authenticated;
