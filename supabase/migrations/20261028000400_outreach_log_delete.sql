-- Outreach logs: undo a day's log saved by mistake. Whoever last saved it, or
-- an admin, can remove it; the ID goes back to "not logged" for that day.
-- Tags: OUTREACH SEC-AUTHZ

create or replace function public.delete_outreach_log(p_outreach_id uuid, p_date date) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.outreach_ids; l public.outreach_logs;
begin
  perform app.require_uid();
  select * into i from public.outreach_ids where id = p_outreach_id;
  if not found or not app.is_member(i.organization_id) then perform app.fail('OT404', 'ID not found'); end if;
  perform app.require_member(i.organization_id);
  select * into l from public.outreach_logs where outreach_id = i.id and log_date = p_date for update;
  if not found then perform app.fail('OT404', 'nothing logged for that day'); end if;
  if l.logged_by <> auth.uid() and not app.is_admin(i.organization_id) then
    perform app.fail('OT403', 'only whoever saved this log, or an admin, can remove it');
  end if;
  delete from public.outreach_logs where id = l.id;
  perform app.audit(i.organization_id, 'outreach_log.deleted', 'outreach_id', i.id,
    jsonb_build_object('code', i.code, 'date', p_date, 'sent', l.sent, 'logged_by', l.logged_by));
end $$;

revoke execute on function public.delete_outreach_log(uuid, date) from public, anon;
grant execute on function public.delete_outreach_log(uuid, date) to authenticated;
