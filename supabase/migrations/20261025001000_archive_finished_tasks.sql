-- "Delete" finished tasks (approved or cancelled) from every list, admin-only.
-- Tasks are archived, not erased: closed daily-report snapshots and the
-- append-only history keep referring to them, and an archived task can be
-- restored. Both actions are recorded in the task's history.  Tags: FR-010 FR-013

alter table public.tasks
  add column archived_at timestamptz,
  add column archived_by uuid references public.profiles (user_id),
  add constraint tasks_archive_finished_only check (archived_at is null or status in ('approved', 'cancelled'));
create index tasks_org_active_idx on public.tasks (organization_id, planned_date desc) where archived_at is null;

alter table public.task_events drop constraint task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (event_type in (
  'created', 'updated', 'assigned', 'reassigned', 'started', 'submitted',
  'approved', 'changes_requested', 'resumed', 'reopened', 'cancelled',
  'carried_forward', 'comment_added', 'attachment_added', 'archived', 'restored'));

create or replace function public.archive_task(p_task_id uuid) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if t.archived_at is not null then return t; end if;
  if t.status not in ('approved', 'cancelled') then
    perform app.fail('OT409', 'only approved or cancelled tasks can be deleted (task is ' || t.status || ')');
  end if;
  update public.tasks set archived_at = now(), archived_by = auth.uid() where id = t.id returning * into n;
  perform app.log_event(n, 'archived', t.status, t.status);
  return n;
end $$;

create or replace function public.restore_task(p_task_id uuid) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if t.archived_at is null then return t; end if;
  update public.tasks set archived_at = null, archived_by = null where id = t.id returning * into n;
  perform app.log_event(n, 'restored', t.status, t.status);
  return n;
end $$;

-- "Clear finished tasks": archive every approved/cancelled task at once.
create or replace function public.archive_finished_tasks(p_organization_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r public.tasks; n integer := 0;
begin
  perform app.require_admin(p_organization_id);
  for r in
    update public.tasks set archived_at = now(), archived_by = auth.uid()
     where organization_id = p_organization_id and archived_at is null and status in ('approved', 'cancelled')
    returning *
  loop
    perform app.log_event(r, 'archived', r.status, r.status);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.archive_task(uuid), public.restore_task(uuid), public.archive_finished_tasks(uuid) from public, anon;
grant execute on function public.archive_task(uuid), public.restore_task(uuid), public.archive_finished_tasks(uuid) to authenticated;
