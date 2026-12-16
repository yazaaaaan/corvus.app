-- A closed day is locked: no task can be created on it, or moved onto it by an
-- edit or carry-forward. Reopen the day first.
--
-- Closing a day now removes ALL of that day's tasks from the lists (not just
-- approved/cancelled), except the ones being carried forward to a later day.
-- Still archived, not erased: the closed snapshot and history keep them, and
-- closing again after a reopen snapshots them too.  Tags: FR-011 FR-013

create or replace function app.forbid_closed_day() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.planned_date is not distinct from old.planned_date then return new; end if;
  if exists (select 1 from public.daily_reports
              where organization_id = new.organization_id and report_date = new.planned_date and status = 'closed') then
    perform app.fail('OT409', new.planned_date::text || ' is closed; reopen the day to add tasks to it');
  end if;
  return new;
end $$;

create trigger tasks_forbid_closed_day before insert or update of planned_date on public.tasks
  for each row execute function app.forbid_closed_day();

-- Unfinished tasks can be archived now too (by day close).
alter table public.tasks drop constraint tasks_archive_finished_only;

-- The snapshot for this version is written before the status flips, so it
-- tells us which tasks are about to be carried forward; those stay live.
create or replace function app.archive_done_on_close() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.tasks;
begin
  if new.status = 'closed' and old.status is distinct from 'closed' then
    for r in
      update public.tasks t set archived_at = now(), archived_by = coalesce(auth.uid(), new.closed_by)
       where t.organization_id = new.organization_id and t.planned_date = new.report_date
         and t.archived_at is null
         and not exists (select 1 from public.daily_report_tasks s
                          where s.report_id = new.id and s.report_version = new.version
                            and s.task_id = t.id and s.carry_forward_date is not null)
      returning t.*
    loop
      insert into public.task_events (organization_id, task_id, actor_id, event_type, from_status, to_status, metadata)
      values (r.organization_id, r.id, coalesce(auth.uid(), new.closed_by), 'archived', r.status, r.status,
              jsonb_build_object('reason', 'day closed', 'report_date', new.report_date));
    end loop;
  end if;
  return new;
end $$;
