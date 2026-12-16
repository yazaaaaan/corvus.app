-- Check Calendly every 30 seconds (was every 2 minutes), so a new booking is
-- in Meetings and alerted (push + email) within about half a minute, with OPS
-- open or not. pg_cron 1.5+ takes '30 seconds'; older versions fall back to
-- every minute.  Tags: MEETINGS FR-008

do $outer$
declare v_cmd text;
begin
  if exists (select 1 from pg_namespace where nspname = 'cron')
     and exists (select 1 from cron.job where jobname = 'ops-calendly-sync') then
    select command into v_cmd from cron.job where jobname = 'ops-calendly-sync';
    perform cron.unschedule('ops-calendly-sync');
    begin
      perform cron.schedule('ops-calendly-sync', '30 seconds', v_cmd);
    exception when others then
      perform cron.schedule('ops-calendly-sync', '* * * * *', v_cmd);
      raise warning 'pg_cron has no seconds schedules here; Calendly is checked every minute';
    end;
  end if;
exception when others then
  raise warning 'Calendly sync schedule not changed: %', sqlerrm;
end
$outer$;
