-- Manual delete is for cancelled tasks only (approved ones leave the lists
-- when their day is closed). Archived, not erased: reports and history keep
-- the task.  Tags: FR-013

create or replace function public.archive_task(p_task_id uuid) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if t.archived_at is not null then return t; end if;
  if t.status <> 'cancelled' then
    perform app.fail('OT409', 'only cancelled tasks can be deleted (task is ' || t.status || ')');
  end if;
  update public.tasks set archived_at = now(), archived_by = auth.uid() where id = t.id returning * into n;
  perform app.log_event(n, 'archived', t.status, t.status);
  return n;
end $$;
