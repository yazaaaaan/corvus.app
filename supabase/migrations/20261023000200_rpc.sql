-- =============================================================================
-- Trusted operations (the ONLY write path for clients)
-- Tags: FR-002..FR-012 FR-015 AC-01..AC-12  SEC-AUTHZ SEC-IDEMPOTENCY
--       (PRD §5 workflows, §7 state machine, §10 critical-operation pattern)
--
-- Every function:
--   1. authenticates the actor (auth.uid()) and resolves active membership/role;
--   2. locks the row and validates current state + permission;
--   3. performs all changes, writes the audit event and in-app notification
--      in ONE transaction (the function call);
--   4. uses server time (now()) for every authoritative timestamp.
-- Callers never supply actor, organization (for task ops), role, status or
-- timestamps — these are derived server-side (PRD §12 "do not trust ...").
--
-- Error codes (mapped to HTTP by lib/api/errors.ts):
--   OT401 unauthenticated · OT403 forbidden · OT404 not found
--   OT409 conflict / invalid transition · OT422 validation
-- =============================================================================

-- ---------------------------------------------------------------- helpers ----
create or replace function app.fail(p_code text, p_message text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', p_message using errcode = p_code;
end $$;

create or replace function app.require_uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null then perform app.fail('OT401', 'authentication required'); end if;
  return v;
end $$;

-- Raises unless caller is an ACTIVE member; returns the caller's role.
create or replace function app.require_member(p_org uuid) returns public.member_role
language plpgsql stable security definer set search_path = '' as $$
declare v_role public.member_role;
begin
  perform app.require_uid();
  v_role := app.role_in(p_org);
  if v_role is null then perform app.fail('OT403', 'not an active member of this organization'); end if;
  return v_role;
end $$;

create or replace function app.require_admin(p_org uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.require_member(p_org) <> 'admin' then
    perform app.fail('OT403', 'admin role required');
  end if;
end $$;

create or replace function app.clean(p text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(coalesce(p, '')), p_max)
$$;

create or replace function app.require_text(p text, p_field text, p_max int) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or char_length(btrim(p)) = 0 then
    perform app.fail('OT422', p_field || ' is required');
  end if;
  if char_length(btrim(p)) > p_max then
    perform app.fail('OT422', p_field || ' is too long');
  end if;
  return btrim(p);
end $$;

create or replace function app.is_valid_timezone(p_tz text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz)
$$;

create or replace function app.org_today(p_org uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone o.timezone)::date from public.organizations o where o.id = p_org
$$;

-- Lock a task the caller is allowed to see. Unknown and unauthorized look the
-- same (OT404) so identifiers cannot be probed across organizations.  [§3.2]
create or replace function app.lock_task(p_task uuid) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  perform app.require_uid();
  select * into t from public.tasks where id = p_task for update;
  if not found or not app.can_read_task(p_task) then
    perform app.fail('OT404', 'task not found');
  end if;
  return t;
end $$;

-- Idempotency: has this actor already performed this request?    [§7.3]
create or replace function app.already_done(p_task uuid, p_request uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_task uuid;
begin
  if p_request is null then return false; end if;
  select task_id into v_task from public.task_events
   where actor_id = auth.uid() and request_id = p_request;
  if not found then return false; end if;
  if v_task <> p_task then perform app.fail('OT409', 'request id already used for another task'); end if;
  return true;
end $$;

create or replace function app.log_event(
  p_task public.tasks, p_type text, p_from public.task_status, p_to public.task_status,
  p_meta jsonb default '{}'::jsonb, p_request uuid default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.task_events (organization_id, task_id, actor_id, event_type, from_status, to_status, metadata, request_id)
  values (p_task.organization_id, p_task.id, auth.uid(), p_type, p_from, p_to, coalesce(p_meta, '{}'::jsonb), p_request)
$$;

create or replace function app.audit(p_org uuid, p_action text, p_entity text, p_id uuid, p_meta jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_org, auth.uid(), p_action, p_entity, p_id, coalesce(p_meta, '{}'::jsonb))
$$;

-- Persist an in-app notification and (if the recipient opted in) a durable
-- external delivery intent in the same transaction.            [FR-008 §13]
create or replace function app.notify(
  p_org uuid, p_recipient uuid, p_task uuid, p_type text, p_payload jsonb,
  p_dedupe text default null, p_report uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_recipient is null then return; end if;
  insert into public.notifications (organization_id, recipient_id, task_id, report_id, type, payload, dedupe_key)
  values (p_org, p_recipient, p_task, p_report, p_type, coalesce(p_payload, '{}'::jsonb), p_dedupe)
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is not null and exists (
    select 1 from public.profiles where user_id = p_recipient and notify_email and is_active
  ) then
    insert into public.notification_deliveries (notification_id, channel) values (v_id, 'email');
  end if;
end $$;

-- Notify every active reviewer/admin except the actor.
create or replace function app.notify_reviewers(p_task public.tasks, p_type text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = p_task.organization_id and m.status = 'active' and p.is_active
       and m.role in ('admin', 'reviewer') and m.user_id <> auth.uid()
  loop
    perform app.notify(p_task.organization_id, r.user_id, p_task.id, p_type, p_payload);
  end loop;
end $$;

create or replace function app.require_active_assignee(p_org uuid, p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = p_org and m.user_id = p_user and m.status = 'active' and p.is_active
  ) then
    perform app.fail('OT422', 'assignee must be an active member of this organization');
  end if;
end $$;

create or replace function app.validate_due(p_org uuid, p_planned date, p_due timestamptz) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_tz text;
begin
  if p_due is null then return; end if;
  select timezone into v_tz from public.organizations where id = p_org;
  if p_due < (p_planned::timestamp at time zone v_tz) then
    perform app.fail('OT422', 'deadline cannot be before the planned date');
  end if;
end $$;

-- ============================================================ tasks ==========

-- FR-003 / AC-01: create (optionally assign in the same transaction).
create or replace function public.create_task(
  p_organization_id uuid,
  p_title text,
  p_planned_date date,
  p_description text default '',
  p_expected_output text default '',
  p_acceptance_criteria text default '',
  p_priority public.task_priority default 'medium',
  p_due_at timestamptz default null,
  p_assignee_id uuid default null,
  p_project_id uuid default null,
  p_request_id uuid default null
) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  perform app.require_admin(p_organization_id);
  if p_request_id is not null then
    select tk.* into t from public.task_events e join public.tasks tk on tk.id = e.task_id
     where e.actor_id = auth.uid() and e.request_id = p_request_id;
    if found then return t; end if;                         -- idempotent replay
  end if;
  if p_planned_date is null then perform app.fail('OT422', 'planned date is required'); end if;
  perform app.validate_due(p_organization_id, p_planned_date, p_due_at);
  if p_assignee_id is not null then
    perform app.require_active_assignee(p_organization_id, p_assignee_id);
  end if;

  insert into public.tasks (organization_id, project_id, title, description, expected_output,
                            acceptance_criteria, created_by, priority, planned_date, due_at)
  values (p_organization_id, p_project_id, app.require_text(p_title, 'title', 200),
          app.clean(p_description, 10000), app.clean(p_expected_output, 4000),
          app.clean(p_acceptance_criteria, 4000), auth.uid(), coalesce(p_priority, 'medium'),
          p_planned_date, p_due_at)
  returning * into t;
  perform app.log_event(t, 'created', null, 'draft', '{}'::jsonb, p_request_id);

  if p_assignee_id is not null then
    update public.tasks set assignee_id = p_assignee_id, status = 'assigned', version = version + 1
     where id = t.id returning * into t;
    perform app.log_event(t, 'assigned', 'draft', 'assigned',
      jsonb_build_object('previous_assignee_id', null, 'new_assignee_id', p_assignee_id));
    perform app.notify(t.organization_id, p_assignee_id, t.id, 'task_assigned',
      jsonb_build_object('title', t.title, 'due_at', t.due_at));
  end if;
  return t;
end $$;

-- "Editing before execution" (PRD §4.1): only draft/assigned tasks.
create or replace function public.update_task(
  p_task_id uuid,
  p_title text,
  p_planned_date date,
  p_description text,
  p_expected_output text,
  p_acceptance_criteria text,
  p_priority public.task_priority,
  p_due_at timestamptz,
  p_expected_version integer default null
) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if p_expected_version is not null and p_expected_version <> t.version then
    perform app.fail('OT409', 'task was modified by someone else; reload and try again');
  end if;
  if t.status not in ('draft', 'assigned') then
    perform app.fail('OT409', 'task can only be edited before work starts');
  end if;
  if p_planned_date is null then perform app.fail('OT422', 'planned date is required'); end if;
  perform app.validate_due(t.organization_id, p_planned_date, p_due_at);

  update public.tasks set
    title = app.require_text(p_title, 'title', 200),
    description = app.clean(p_description, 10000),
    expected_output = app.clean(p_expected_output, 4000),
    acceptance_criteria = app.clean(p_acceptance_criteria, 4000),
    priority = coalesce(p_priority, t.priority),
    planned_date = p_planned_date,
    due_at = p_due_at,
    version = version + 1
  where id = t.id returning * into n;

  perform app.log_event(n, 'updated', t.status, n.status, jsonb_strip_nulls(jsonb_build_object(
    'title',        case when n.title is distinct from t.title then jsonb_build_object('from', t.title, 'to', n.title) end,
    'priority',     case when n.priority is distinct from t.priority then jsonb_build_object('from', t.priority, 'to', n.priority) end,
    'planned_date', case when n.planned_date is distinct from t.planned_date then jsonb_build_object('from', t.planned_date, 'to', n.planned_date) end,
    'due_at',       case when n.due_at is distinct from t.due_at then jsonb_build_object('from', t.due_at, 'to', n.due_at) end,
    'content_changed', (n.description, n.expected_output, n.acceptance_criteria)
                       is distinct from (t.description, t.expected_output, t.acceptance_criteria)
  )));
  return n;
end $$;

-- FR-004 / AC-02: assign or reassign, preserving history.
create or replace function public.assign_task(p_task_id uuid, p_assignee_id uuid, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if app.already_done(t.id, p_request_id) then return t; end if;
  if t.status not in ('draft', 'assigned', 'in_progress', 'changes_requested') then
    perform app.fail('OT409', 'cannot assign a task that is ' || t.status);
  end if;
  if p_assignee_id is null then perform app.fail('OT422', 'assignee is required'); end if;
  if t.assignee_id = p_assignee_id then perform app.fail('OT409', 'task is already assigned to this member'); end if;
  perform app.require_active_assignee(t.organization_id, p_assignee_id);

  -- A new owner has not started yet, so reassignment resets to 'assigned'.
  update public.tasks set assignee_id = p_assignee_id, status = 'assigned', version = version + 1
   where id = t.id returning * into n;

  perform app.log_event(n, case when t.assignee_id is null then 'assigned' else 'reassigned' end,
    t.status, 'assigned',
    jsonb_build_object('previous_assignee_id', t.assignee_id, 'new_assignee_id', p_assignee_id),
    p_request_id);
  perform app.notify(n.organization_id, p_assignee_id, n.id, 'task_assigned',
    jsonb_build_object('title', n.title, 'due_at', n.due_at));
  if t.assignee_id is not null then
    perform app.notify(n.organization_id, t.assignee_id, n.id, 'task_unassigned',
      jsonb_build_object('title', n.title));
  end if;
  return n;
end $$;

-- assigned -> in_progress (start) | changes_requested -> in_progress (resume)
create or replace function public.start_task(p_task_id uuid, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_member(t.organization_id);
  if t.assignee_id is distinct from auth.uid() then
    perform app.fail('OT403', 'only the assignee can start this task');
  end if;
  if app.already_done(t.id, p_request_id) then return t; end if;
  if t.status not in ('assigned', 'changes_requested') then
    perform app.fail('OT409', 'cannot start a task that is ' || t.status);
  end if;
  update public.tasks set status = 'in_progress', version = version + 1
   where id = t.id returning * into n;
  perform app.log_event(n, case when t.status = 'assigned' then 'started' else 'resumed' end,
    t.status, 'in_progress', '{}'::jsonb, p_request_id);
  return n;
end $$;

-- AC-04: submission is distinct from approval. assigned|in_progress -> submitted
create or replace function public.submit_task(
  p_task_id uuid, p_note text default '', p_deliverable_url text default null, p_request_id uuid default null
) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_member(t.organization_id);
  if t.assignee_id is distinct from auth.uid() then
    perform app.fail('OT403', 'only the assignee can submit this task');
  end if;
  if app.already_done(t.id, p_request_id) then return t; end if;
  if t.status not in ('assigned', 'in_progress') then
    perform app.fail('OT409', 'cannot submit a task that is ' || t.status);
  end if;
  if p_deliverable_url is not null and (p_deliverable_url !~ '^https://' or char_length(p_deliverable_url) > 2000) then
    perform app.fail('OT422', 'deliverable link must be an https:// URL');
  end if;

  update public.tasks set status = 'submitted', submitted_at = now(), version = version + 1
   where id = t.id returning * into n;
  if p_deliverable_url is not null then
    insert into public.task_comments (organization_id, task_id, author_id, kind, body, url)
    values (n.organization_id, n.id, auth.uid(), 'deliverable_link',
            coalesce(nullif(app.clean(p_note, 5000), ''), 'Deliverable'), p_deliverable_url);
  end if;
  perform app.log_event(n, 'submitted', t.status, 'submitted',
    jsonb_strip_nulls(jsonb_build_object('note', nullif(app.clean(p_note, 5000), ''), 'deliverable_url', p_deliverable_url)),
    p_request_id);
  perform app.notify_reviewers(n, 'task_submitted', jsonb_build_object('title', n.title, 'submitted_at', n.submitted_at));
  return n;
end $$;

-- AC-05: submitted -> approved. Reviewer may never approve their own work.
create or replace function public.approve_task(p_task_id uuid, p_note text default '', p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  if not app.can_review(t.organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  if t.assignee_id = auth.uid() then perform app.fail('OT403', 'you cannot approve your own work'); end if;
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

-- AC-05: submitted -> changes_requested, feedback mandatory.
create or replace function public.request_changes(p_task_id uuid, p_feedback text, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks; v_feedback text;
begin
  t := app.lock_task(p_task_id);
  if not app.can_review(t.organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  if t.assignee_id = auth.uid() then perform app.fail('OT403', 'you cannot review your own work'); end if;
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

-- approved -> in_progress | changes_requested, reason mandatory.
create or replace function public.reopen_task(p_task_id uuid, p_target public.task_status, p_reason text, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks; v_reason text;
begin
  t := app.lock_task(p_task_id);
  if not app.can_review(t.organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  if app.already_done(t.id, p_request_id) then return t; end if;
  v_reason := app.require_text(p_reason, 'reason', 2000);
  if p_target not in ('in_progress', 'changes_requested') then
    perform app.fail('OT422', 'reopen target must be in_progress or changes_requested');
  end if;
  if t.status <> 'approved' then perform app.fail('OT409', 'only approved tasks can be reopened'); end if;
  update public.tasks set status = p_target, approved_at = null, approved_by = null, version = version + 1
   where id = t.id returning * into n;
  perform app.log_event(n, 'reopened', 'approved', p_target,
    jsonb_build_object('reason', v_reason, 'previous_approved_at', t.approved_at, 'previous_approved_by', t.approved_by),
    p_request_id);
  perform app.notify(n.organization_id, n.assignee_id, n.id, 'task_reopened',
    jsonb_build_object('title', n.title, 'reason', v_reason));
  return n;
end $$;

create or replace function public.cancel_task(p_task_id uuid, p_reason text, p_request_id uuid default null)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks; v_reason text;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if app.already_done(t.id, p_request_id) then return t; end if;
  v_reason := app.require_text(p_reason, 'reason', 2000);
  if t.status in ('approved', 'cancelled') then
    perform app.fail('OT409', 'cannot cancel a task that is ' || t.status);
  end if;
  update public.tasks set status = 'cancelled', cancelled_reason = v_reason, version = version + 1
   where id = t.id returning * into n;
  perform app.log_event(n, 'cancelled', t.status, 'cancelled', jsonb_build_object('reason', v_reason), p_request_id);
  perform app.notify(n.organization_id, n.assignee_id, n.id, 'task_cancelled',
    jsonb_build_object('title', n.title, 'reason', v_reason));
  return n;
end $$;

-- FR-012: move the plan date forward without touching lifecycle status.
create or replace function public.carry_forward_task(p_task_id uuid, p_new_date date, p_reason text default '')
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; n public.tasks;
begin
  t := app.lock_task(p_task_id);
  perform app.require_admin(t.organization_id);
  if t.status in ('approved', 'cancelled') then perform app.fail('OT409', 'finished tasks cannot be carried forward'); end if;
  if p_new_date is null or p_new_date <= t.planned_date then
    perform app.fail('OT422', 'carry-forward date must be after the current planned date');
  end if;
  update public.tasks set planned_date = p_new_date, version = version + 1 where id = t.id returning * into n;
  perform app.log_event(n, 'carried_forward', t.status, t.status, jsonb_strip_nulls(jsonb_build_object(
    'from_date', t.planned_date, 'to_date', p_new_date, 'reason', nullif(app.clean(p_reason, 2000), ''))));
  return n;
end $$;

-- FR-005: progress notes / comments / deliverable links.
create or replace function public.add_task_comment(
  p_task_id uuid, p_body text, p_kind public.comment_kind default 'comment', p_url text default null
) returns public.task_comments
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; c public.task_comments;
begin
  t := app.lock_task(p_task_id);
  perform app.require_member(t.organization_id);
  if p_url is not null and (p_url !~ '^https://' or char_length(p_url) > 2000) then
    perform app.fail('OT422', 'links must be https:// URLs');
  end if;
  if p_kind = 'deliverable_link' and p_url is null then perform app.fail('OT422', 'deliverable link requires a URL'); end if;
  insert into public.task_comments (organization_id, task_id, author_id, kind, body, url)
  values (t.organization_id, t.id, auth.uid(), coalesce(p_kind, 'comment'), app.require_text(p_body, 'comment', 5000), p_url)
  returning * into c;
  return c;
end $$;

-- FR-014: register metadata for a file already uploaded to the private bucket.
-- Path layout: <organization_id>/<task_id>/<random uuid>/<filename>
create or replace function public.register_task_attachment(
  p_task_id uuid, p_storage_path text, p_filename text, p_content_type text, p_size_bytes bigint
) returns public.task_attachments
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; a public.task_attachments; v_parts text[];
begin
  t := app.lock_task(p_task_id);
  perform app.require_member(t.organization_id);
  if not (t.assignee_id = auth.uid() or app.can_review(t.organization_id)) then
    perform app.fail('OT403', 'only the assignee or a reviewer can attach files');
  end if;
  if t.status = 'cancelled' then perform app.fail('OT409', 'task is cancelled'); end if;
  v_parts := string_to_array(p_storage_path, '/');
  if array_length(v_parts, 1) <> 4 or v_parts[1] <> t.organization_id::text or v_parts[2] <> t.id::text
     or v_parts[3] !~ '^[0-9a-f-]{36}$' or p_storage_path ~ '\.\.' then
    perform app.fail('OT422', 'invalid storage path');
  end if;
  if p_content_type not in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv',
      'application/zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation') then
    perform app.fail('OT422', 'file type not allowed');
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 10485760 then
    perform app.fail('OT422', 'file must be between 1 byte and 10 MB');
  end if;
  -- On Supabase, the object must really exist and be owned by the caller.
  if to_regclass('storage.objects') is not null then
    execute 'select 1 from storage.objects where bucket_id = $1 and name = $2 and owner_id = $3::text'
      using 'task-attachments', p_storage_path, auth.uid();
    if not found then perform app.fail('OT422', 'uploaded file not found'); end if;
  end if;
  insert into public.task_attachments (organization_id, task_id, uploaded_by, storage_path, filename, content_type, size_bytes)
  values (t.organization_id, t.id, auth.uid(), p_storage_path, app.require_text(p_filename, 'filename', 255), p_content_type, p_size_bytes)
  returning * into a;
  perform app.log_event(t, 'attachment_added', t.status, t.status,
    jsonb_build_object('attachment_id', a.id, 'filename', a.filename, 'size_bytes', a.size_bytes));
  return a;
end $$;

-- ===================================================== notifications ========
create or replace function public.mark_notification_read(p_notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_uid();
  update public.notifications set read_at = coalesce(read_at, now())
   where id = p_notification_id and recipient_id = auth.uid();
  if not found then perform app.fail('OT404', 'notification not found'); end if;
end $$;

create or replace function public.mark_all_notifications_read() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform app.require_uid();
  update public.notifications set read_at = now() where recipient_id = auth.uid() and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- ===================================================== daily reports ========
-- Single source of truth for report rows + metric definitions (PRD §14.2),
-- used by both the live dashboard preview and the closing snapshot.
--
-- Scope: tasks whose planned_date = report date.
-- Denominator policy: cancelled tasks are EXCLUDED from rate denominators and
-- reported separately. Overdue (execution) excludes submitted work; submitted
-- work past its deadline is reported as "pending review past due" so reviewer
-- turnaround is never counted as employee failure.
create or replace function app.report_task_rows(p_org uuid, p_date date, p_as_of timestamptz)
returns table (
  task_id uuid, title text, assignee_id uuid, assignee_name text, priority public.task_priority,
  planned_date date, due_at timestamptz, status public.task_status, submitted_at timestamptz,
  approved_at timestamptz, was_overdue boolean, approved_on_time boolean
)
language sql stable security definer set search_path = '' as $$
  select t.id, t.title, t.assignee_id, nullif(coalesce(nullif(p.full_name, ''), p.email), ''), t.priority,
         t.planned_date, t.due_at, t.status, t.submitted_at, t.approved_at,
         (t.due_at is not null and t.due_at < p_as_of and t.status not in ('approved', 'cancelled', 'submitted')),
         case when t.status = 'approved' and t.due_at is not null then t.approved_at <= t.due_at end
  from public.tasks t
  left join public.profiles p on p.user_id = t.assignee_id
  where t.organization_id = p_org and t.planned_date = p_date
  order by t.priority desc, t.due_at nulls last, t.created_at
$$;

create or replace function app.metrics_for(p_rows jsonb, p_as_of timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  with r as (
    select (x ->> 'status')::public.task_status as status,
           (x ->> 'due_at')::timestamptz as due_at,
           (x ->> 'was_overdue')::boolean as was_overdue,
           (x ->> 'approved_on_time')::boolean as approved_on_time,
           (x ->> 'carry_forward_date') as carry
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
  )
  select jsonb_build_object(
    'planned',               count(*),
    'denominator',           count(*) filter (where status <> 'cancelled'),
    'approved',              count(*) filter (where status = 'approved'),
    'approved_on_time',      count(*) filter (where approved_on_time),
    'with_deadline',         count(*) filter (where status <> 'cancelled' and due_at is not null),
    'submitted_pending',     count(*) filter (where status = 'submitted'),
    'pending_review_past_due', count(*) filter (where status = 'submitted' and due_at is not null and due_at < p_as_of),
    'in_progress',           count(*) filter (where status = 'in_progress'),
    'changes_requested',     count(*) filter (where status = 'changes_requested'),
    'not_started',           count(*) filter (where status in ('draft', 'assigned')),
    'overdue',               count(*) filter (where was_overdue),
    'cancelled',             count(*) filter (where status = 'cancelled'),
    'carried_forward',       count(*) filter (where carry is not null)
  )
  from r
$$;

create or replace function public.get_report_preview(p_organization_id uuid, p_report_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'reviewer role required'); end if;
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
    from app.report_task_rows(p_organization_id, p_report_date, now()) r;
  return jsonb_build_object('as_of', now(), 'rows', v_rows, 'metrics', app.metrics_for(v_rows, now()));
end $$;

-- FR-011 / AC-10: close the day and freeze an immutable snapshot.
-- p_carry_forward: [{"task_id": "...", "date": "YYYY-MM-DD"}, ...]
create or replace function public.close_daily_report(
  p_organization_id uuid, p_report_date date,
  p_summary text default '', p_blockers text default '', p_notes text default '',
  p_carry_forward jsonb default '[]'::jsonb
) returns public.daily_reports
language plpgsql security definer set search_path = '' as $$
declare
  rpt public.daily_reports; v_tz text; v_rows jsonb; v_version int; c jsonb; v_task uuid; v_date date; r record;
begin
  perform app.require_admin(p_organization_id);
  select timezone into v_tz from public.organizations where id = p_organization_id;
  if p_report_date is null or p_report_date > app.org_today(p_organization_id) then
    perform app.fail('OT422', 'cannot close a future reporting date');
  end if;
  if jsonb_typeof(coalesce(p_carry_forward, '[]'::jsonb)) <> 'array' then
    perform app.fail('OT422', 'carry_forward must be an array');
  end if;

  insert into public.daily_reports (organization_id, report_date, timezone, created_by)
  values (p_organization_id, p_report_date, v_tz, auth.uid())
  on conflict (organization_id, report_date) do nothing;
  select * into rpt from public.daily_reports
   where organization_id = p_organization_id and report_date = p_report_date for update;
  if rpt.status = 'closed' then perform app.fail('OT409', 'report is already closed'); end if;
  v_version := rpt.version + 1;

  -- Validate carry-forward entries against the day's unfinished tasks.
  for c in select * from jsonb_array_elements(coalesce(p_carry_forward, '[]'::jsonb)) loop
    begin
      v_task := (c ->> 'task_id')::uuid; v_date := (c ->> 'date')::date;
    exception when others then
      perform app.fail('OT422', 'invalid carry-forward entry');
    end;
    if v_date is null or v_date <= p_report_date then
      perform app.fail('OT422', 'carry-forward date must be after the reporting date');
    end if;
    if not exists (select 1 from public.tasks where id = v_task and organization_id = p_organization_id
                   and planned_date = p_report_date and status not in ('approved', 'cancelled')) then
      perform app.fail('OT422', 'carry-forward task must be an unfinished task of this day');
    end if;
  end loop;

  -- Snapshot BEFORE applying carry-forward, so the original plan is preserved.
  for r in select * from app.report_task_rows(p_organization_id, p_report_date, now()) loop
    insert into public.daily_report_tasks (report_id, report_version, task_id, title, assignee_id, assignee_name,
      priority, planned_date, due_at, end_of_day_status, submitted_at, approved_at, was_overdue, approved_on_time,
      carry_forward_date)
    values (rpt.id, v_version, r.task_id, r.title, r.assignee_id, r.assignee_name, r.priority, r.planned_date,
      r.due_at, r.status, r.submitted_at, r.approved_at, r.was_overdue, r.approved_on_time,
      (select (x ->> 'date')::date from jsonb_array_elements(coalesce(p_carry_forward, '[]'::jsonb)) x
        where (x ->> 'task_id')::uuid = r.task_id limit 1));
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
      'status', end_of_day_status, 'due_at', due_at, 'was_overdue', was_overdue,
      'approved_on_time', approved_on_time, 'carry_forward_date', carry_forward_date)), '[]'::jsonb)
    into v_rows
    from public.daily_report_tasks where report_id = rpt.id and report_version = v_version;

  update public.daily_reports set
    status = 'closed', version = v_version, closed_at = now(), closed_by = auth.uid(),
    summary = app.clean(p_summary, 10000), blockers = app.clean(p_blockers, 10000), notes = app.clean(p_notes, 10000),
    metrics = app.metrics_for(v_rows, now())
  where id = rpt.id returning * into rpt;

  -- Apply carry-forward to live tasks (each records its own task event).
  for c in select * from jsonb_array_elements(coalesce(p_carry_forward, '[]'::jsonb)) loop
    perform public.carry_forward_task((c ->> 'task_id')::uuid, (c ->> 'date')::date,
      'carried forward at close of ' || p_report_date::text);
  end loop;

  perform app.audit(p_organization_id, 'report.closed', 'daily_report', rpt.id,
    jsonb_build_object('report_date', p_report_date, 'version', v_version, 'timezone', v_tz));
  for r in select m.user_id from public.memberships m
            where m.organization_id = p_organization_id and m.status = 'active' and m.role = 'admin' loop
    perform app.notify(p_organization_id, r.user_id, null, 'day_closed',
      jsonb_build_object('report_date', p_report_date, 'version', v_version), null, rpt.id);
  end loop;
  return rpt;
end $$;

-- AC-11: reopen only with authorization + reason; previous snapshot is kept.
create or replace function public.reopen_daily_report(p_report_id uuid, p_reason text) returns public.daily_reports
language plpgsql security definer set search_path = '' as $$
declare rpt public.daily_reports; v_reason text;
begin
  perform app.require_uid();
  select * into rpt from public.daily_reports where id = p_report_id for update;
  if not found or not app.can_review(rpt.organization_id) then perform app.fail('OT404', 'report not found'); end if;
  perform app.require_admin(rpt.organization_id);
  v_reason := app.require_text(p_reason, 'reason', 2000);
  if rpt.status <> 'closed' then perform app.fail('OT409', 'report is not closed'); end if;
  update public.daily_reports set status = 'open', closed_at = null, closed_by = null
   where id = rpt.id returning * into rpt;
  perform app.audit(rpt.organization_id, 'report.reopened', 'daily_report', rpt.id,
    jsonb_build_object('report_date', rpt.report_date, 'reason', v_reason, 'closed_version', rpt.version));
  return rpt;
end $$;

-- ======================================================= membership =========
create or replace function public.invite_member(p_organization_id uuid, p_email text, p_role public.member_role default 'member')
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform app.require_admin(p_organization_id);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    perform app.fail('OT422', 'a valid email is required');
  end if;
  if exists (select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
             where m.organization_id = p_organization_id and p.email = v_email) then
    perform app.fail('OT409', 'this person is already a member');
  end if;
  -- Replace an older pending invitation for the same email.
  update public.invitations set revoked_at = now()
   where organization_id = p_organization_id and email = v_email and accepted_at is null and revoked_at is null;
  insert into public.invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, coalesce(p_role, 'member'), auth.uid()) returning * into i;
  perform app.audit(p_organization_id, 'member.invited', 'invitation', i.id, jsonb_build_object('email', v_email, 'role', i.role));
  return i;
end $$;

create or replace function public.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.invitations;
begin
  perform app.require_uid();
  select * into i from public.invitations where id = p_invitation_id for update;
  if not found or not app.is_admin(i.organization_id) then perform app.fail('OT404', 'invitation not found'); end if;
  if i.accepted_at is not null or i.revoked_at is not null then perform app.fail('OT409', 'invitation is no longer pending'); end if;
  update public.invitations set revoked_at = now() where id = i.id;
  perform app.audit(i.organization_id, 'member.invitation_revoked', 'invitation', i.id, jsonb_build_object('email', i.email));
end $$;

-- The signed-in user's verified email must match the invitation.
create or replace function public.accept_invitation(p_invitation_id uuid) returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare i public.invitations; m public.memberships; v_email text;
begin
  perform app.require_uid();
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  select * into i from public.invitations where id = p_invitation_id for update;
  if not found or v_email is null or i.email <> v_email then perform app.fail('OT404', 'invitation not found'); end if;
  if i.accepted_at is not null or i.revoked_at is not null then perform app.fail('OT409', 'invitation is no longer valid'); end if;
  if i.expires_at < now() then perform app.fail('OT409', 'invitation has expired'); end if;
  if exists (select 1 from public.memberships where organization_id = i.organization_id and user_id = auth.uid()) then
    perform app.fail('OT409', 'membership already exists; ask an admin to reactivate it');
  end if;
  insert into public.memberships (organization_id, user_id, role) values (i.organization_id, auth.uid(), i.role) returning * into m;
  update public.invitations set accepted_at = now() where id = i.id;
  perform app.audit(i.organization_id, 'member.joined', 'membership', m.id, jsonb_build_object('role', m.role));
  return m;
end $$;

create or replace function app.assert_not_last_admin(p_org uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.memberships where organization_id = p_org and user_id = p_user and role = 'admin' and status = 'active')
     and (select count(*) from public.memberships where organization_id = p_org and role = 'admin' and status = 'active') <= 1 then
    perform app.fail('OT409', 'an organization must keep at least one active admin');
  end if;
end $$;

create or replace function public.set_member_role(p_organization_id uuid, p_user_id uuid, p_role public.member_role)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; v_old public.member_role;
begin
  perform app.require_admin(p_organization_id);
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found then perform app.fail('OT404', 'member not found'); end if;
  if p_role is null then perform app.fail('OT422', 'role is required'); end if;
  if m.role = p_role then return m; end if;
  if m.role = 'admin' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  v_old := m.role;
  update public.memberships set role = p_role where id = m.id returning * into m;
  perform app.audit(p_organization_id, 'member.role_changed', 'membership', m.id,
    jsonb_build_object('user_id', p_user_id, 'from', v_old, 'to', p_role));
  return m;
end $$;

-- Deactivated users immediately lose every protected operation (all helpers
-- check membership.status).                                       [§3.2]
create or replace function public.set_member_status(p_organization_id uuid, p_user_id uuid, p_status public.membership_status)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships;
begin
  perform app.require_admin(p_organization_id);
  if p_user_id = auth.uid() and p_status = 'deactivated' then perform app.fail('OT409', 'you cannot deactivate yourself'); end if;
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found then perform app.fail('OT404', 'member not found'); end if;
  if p_status is null then perform app.fail('OT422', 'status is required'); end if;
  if m.status = p_status then return m; end if;
  if p_status = 'deactivated' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  update public.memberships set status = p_status where id = m.id returning * into m;
  perform app.audit(p_organization_id, case when p_status = 'deactivated' then 'member.deactivated' else 'member.reactivated' end,
    'membership', m.id, jsonb_build_object('user_id', p_user_id));
  return m;
end $$;

create or replace function public.update_my_profile(p_full_name text, p_notify_email boolean default null)
returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  perform app.require_uid();
  update public.profiles set full_name = app.clean(p_full_name, 120), notify_email = coalesce(p_notify_email, notify_email)
   where user_id = auth.uid() returning * into p;
  return p;
end $$;

create or replace function public.update_organization(p_organization_id uuid, p_name text, p_timezone text)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations; v_old text;
begin
  perform app.require_admin(p_organization_id);
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  select timezone into v_old from public.organizations where id = p_organization_id;
  update public.organizations set name = app.require_text(p_name, 'name', 120), timezone = p_timezone
   where id = p_organization_id returning * into o;
  perform app.audit(p_organization_id, 'organization.updated', 'organization', o.id,
    jsonb_build_object('timezone_from', v_old, 'timezone_to', p_timezone));
  return o;
end $$;

-- ================================================ service-role only =========
-- Bootstrap the first organization + admin (run from scripts/bootstrap.ts).
create or replace function public.bootstrap_organization(p_name text, p_timezone text, p_admin_user_id uuid)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations;
begin
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  if not exists (select 1 from public.profiles where user_id = p_admin_user_id) then
    perform app.fail('OT404', 'admin user has no profile; sign in once first');
  end if;
  insert into public.organizations (name, timezone) values (app.require_text(p_name, 'name', 120), p_timezone) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, p_admin_user_id, 'admin');
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (o.id, null, 'organization.bootstrapped', 'organization', o.id, jsonb_build_object('admin_user_id', p_admin_user_id));
  return o;
end $$;

-- Outbox worker: claim due deliveries (skip locked => safe concurrent workers).
create or replace function public.claim_notification_deliveries(p_limit integer default 25)
returns table (delivery_id uuid, channel text, attempt_count integer, recipient_email text,
               notification_type text, payload jsonb, task_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select d.id from public.notification_deliveries d
     where d.status in ('pending', 'sending') and d.next_attempt_at <= now()
       and (d.locked_until is null or d.locked_until < now())
     order by d.next_attempt_at
     limit least(greatest(p_limit, 1), 100)
     for update skip locked
  ), upd as (
    update public.notification_deliveries d
       set status = 'sending', attempt_count = d.attempt_count + 1, locked_until = now() + interval '5 minutes'
      from due where d.id = due.id
    returning d.id, d.channel, d.attempt_count, d.notification_id
  )
  select upd.id, upd.channel, upd.attempt_count, p.email, n.type, n.payload, n.task_id
    from upd join public.notifications n on n.id = upd.notification_id
    join public.profiles p on p.user_id = n.recipient_id;
end $$;

create or replace function public.complete_notification_delivery(p_delivery_id uuid, p_ok boolean, p_error text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare d public.notification_deliveries;
begin
  select * into d from public.notification_deliveries where id = p_delivery_id for update;
  if not found then return; end if;
  if p_ok then
    update public.notification_deliveries set status = 'delivered', delivered_at = now(), locked_until = null, last_error = null
     where id = d.id;
  elsif d.attempt_count >= 6 then
    update public.notification_deliveries set status = 'failed', locked_until = null, last_error = left(p_error, 1000)
     where id = d.id;
  else
    -- exponential backoff: 1, 2, 4, 8, 16 minutes
    update public.notification_deliveries set status = 'pending', locked_until = null, last_error = left(p_error, 1000),
           next_attempt_at = now() + make_interval(mins => power(2, d.attempt_count - 1)::int)
     where id = d.id;
  end if;
end $$;

-- FR-015: deadline reminders and overdue indications (deduplicated).
create or replace function public.enqueue_deadline_reminders(p_window_minutes integer default 120) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_count int := 0;
begin
  for r in
    select t.* from public.tasks t
     where t.status in ('assigned', 'in_progress', 'changes_requested') and t.assignee_id is not null
       and t.due_at is not null and t.due_at > now() and t.due_at <= now() + make_interval(mins => p_window_minutes)
  loop
    perform app.notify(r.organization_id, r.assignee_id, r.id, 'deadline_approaching',
      jsonb_build_object('title', r.title, 'due_at', r.due_at),
      'due:' || r.id || ':' || extract(epoch from r.due_at)::bigint || ':' || r.assignee_id);
    v_count := v_count + 1;
  end loop;
  for r in
    select t.* from public.tasks t
     where t.status in ('assigned', 'in_progress', 'changes_requested') and t.assignee_id is not null
       and t.due_at is not null and t.due_at <= now()
  loop
    perform app.notify(r.organization_id, r.assignee_id, r.id, 'task_overdue',
      jsonb_build_object('title', r.title, 'due_at', r.due_at),
      'overdue:' || r.id || ':' || extract(epoch from r.due_at)::bigint || ':' || r.assignee_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ============================================================ grants =========
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app from public, anon;

grant execute on function
  public.create_task(uuid, text, date, text, text, text, public.task_priority, timestamptz, uuid, uuid, uuid),
  public.update_task(uuid, text, date, text, text, text, public.task_priority, timestamptz, integer),
  public.assign_task(uuid, uuid, uuid),
  public.start_task(uuid, uuid),
  public.submit_task(uuid, text, text, uuid),
  public.approve_task(uuid, text, uuid),
  public.request_changes(uuid, text, uuid),
  public.reopen_task(uuid, public.task_status, text, uuid),
  public.cancel_task(uuid, text, uuid),
  public.carry_forward_task(uuid, date, text),
  public.add_task_comment(uuid, text, public.comment_kind, text),
  public.register_task_attachment(uuid, text, text, text, bigint),
  public.mark_notification_read(uuid),
  public.mark_all_notifications_read(),
  public.get_report_preview(uuid, date),
  public.close_daily_report(uuid, date, text, text, text, jsonb),
  public.reopen_daily_report(uuid, text),
  public.invite_member(uuid, text, public.member_role),
  public.revoke_invitation(uuid),
  public.accept_invitation(uuid),
  public.set_member_role(uuid, uuid, public.member_role),
  public.set_member_status(uuid, uuid, public.membership_status),
  public.update_my_profile(text, boolean),
  public.update_organization(uuid, text, text)
to authenticated;

grant execute on function
  public.bootstrap_organization(text, text, uuid),
  public.claim_notification_deliveries(integer),
  public.complete_notification_delivery(uuid, boolean, text),
  public.enqueue_deadline_reminders(integer)
to service_role;

-- Helpers the RPCs call run as the definer, but grant to authenticated in case
-- a policy evaluates them in the caller's context.
grant execute on all functions in schema app to authenticated, service_role;
