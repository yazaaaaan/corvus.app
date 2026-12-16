-- Admin nudges a task's owner from the task list ("Remind"), with an optional
-- note. Only for work still on the owner's plate; at most once per 5 minutes
-- per task so a double tap doesn't spam them.  Tags: FR-008 SEC-AUTHZ

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder',
  'task_reminder'));

create or replace function public.remind_task_owner(p_task_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform app.require_uid();
  select * into t from public.tasks where id = p_task_id;
  if not found or not app.is_member(t.organization_id) then perform app.fail('OT404', 'task not found'); end if;
  perform app.require_admin(t.organization_id);
  if t.assignee_id is null then perform app.fail('OT422', 'this task has no owner to remind'); end if;
  if t.status not in ('assigned', 'in_progress', 'changes_requested') then
    perform app.fail('OT409', 'only tasks still being worked on can be reminded');
  end if;
  if exists (select 1 from public.notifications
              where task_id = t.id and type = 'task_reminder' and created_at > now() - interval '5 minutes') then
    perform app.fail('OT409', 'a reminder was just sent for this task; try again in a few minutes');
  end if;
  perform app.notify(t.organization_id, t.assignee_id, t.id, 'task_reminder',
    jsonb_strip_nulls(jsonb_build_object('title', t.title, 'feedback', left(v_note, 500))));
  perform app.audit(t.organization_id, 'task.reminded', 'task', t.id, jsonb_build_object('assignee_id', t.assignee_id));
end $$;

revoke execute on function public.remind_task_owner(uuid, text) from public, anon;
grant execute on function public.remind_task_owner(uuid, text) to authenticated;
