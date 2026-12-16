-- Closing a day now also removes that day's cancelled tasks from the lists
-- (as well as approved ones). Same rules: archived after the snapshot is
-- written, recorded in history, restorable.  Tags: FR-011 FR-013

create or replace function app.archive_done_on_close() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.tasks;
begin
  if new.status = 'closed' and old.status is distinct from 'closed' then
    for r in
      update public.tasks set archived_at = now(), archived_by = coalesce(auth.uid(), new.closed_by)
       where organization_id = new.organization_id and planned_date = new.report_date
         and status in ('approved', 'cancelled') and archived_at is null
      returning *
    loop
      insert into public.task_events (organization_id, task_id, actor_id, event_type, from_status, to_status, metadata)
      values (r.organization_id, r.id, coalesce(auth.uid(), new.closed_by), 'archived', r.status, r.status,
              jsonb_build_object('reason', 'day closed', 'report_date', new.report_date));
    end loop;
  end if;
  return new;
end $$;
