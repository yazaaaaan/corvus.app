-- Admins review their own work too: an admin can approve or request changes on
-- a task assigned to themselves (overdue or not), so it shows in their approval
-- queue. Reviewers still never review their own work. Approval time is always
-- the moment it is granted.                                       [§3.2 FR-007]

create or replace function public.approve_task(p_task_id uuid, p_note text default '', p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  if not app.can_review(t.organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  if t.assignee_id = auth.uid() and app.role_in(t.organization_id) <> 'admin' then
    perform app.fail('OT403', 'you cannot approve your own work');
  end if;
  if app.already_done(t.id, p_request_id) then return t; end if;
  if t.status <> 'submitted' then
    perform app.fail('OT409', 'only submitted tasks can be approved (task is ' || t.status || ')');
  end if;
  update public.tasks set status = 'approved', approved_at = now(), approved_by = auth.uid(), version = version + 1
   where id = t.id returning * into n;
  perform app.log_event(n, 'approved', 'submitted', 'approved',
    jsonb_strip_nulls(jsonb_build_object('note', nullif(app.clean(p_note, 5000), ''))), p_request_id);
  perform app.notify(n.organization_id, n.assignee_id, n.id, 'task_approved',
    jsonb_build_object('title', n.title, 'approved_at', n.approved_at));
  return n;
end $$;

create or replace function public.request_changes(p_task_id uuid, p_feedback text, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks; v_feedback text;
begin
  t := app.lock_task(p_task_id);
  if not app.can_review(t.organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  if t.assignee_id = auth.uid() and app.role_in(t.organization_id) <> 'admin' then
    perform app.fail('OT403', 'you cannot review your own work');
  end if;
  if app.already_done(t.id, p_request_id) then return t; end if;
  v_feedback := app.require_text(p_feedback, 'feedback', 5000);
  if t.status <> 'submitted' then
    perform app.fail('OT409', 'only submitted tasks can be returned (task is ' || t.status || ')');
  end if;
  update public.tasks set status = 'changes_requested', version = version + 1
   where id = t.id returning * into n;
  perform app.log_event(n, 'changes_requested', 'submitted', 'changes_requested',
    jsonb_build_object('feedback', v_feedback), p_request_id);
  perform app.notify(n.organization_id, n.assignee_id, n.id, 'changes_requested',
    jsonb_build_object('title', n.title, 'feedback', v_feedback));
  return n;
end $$;
