-- =============================================================================
-- Startup Operations Tracker — core schema
-- Tags: FR-002 FR-003 FR-004 FR-006 FR-008 FR-010 FR-011 FR-012 FR-014
--       SEC-RLS SEC-AUDIT SEC-INTEGRITY  (PRD §11 Data model, §15 Security)
--
-- Security model (PRD §3.2, §10, §15):
--   * Every table has RLS enabled. Clients (anon/authenticated) get SELECT only,
--     filtered by RLS. They have NO direct INSERT/UPDATE/DELETE on any table.
--   * Every mutation goes through a SECURITY DEFINER function in 001_rpc that
--     authenticates the caller, resolves membership/role, validates the state
--     transition, writes the event + notification in the same transaction.
--   * Event, audit and report-snapshot tables are append-only (trigger-enforced,
--     even for the table owner).
--   * Identifiers are UUIDv4 (non-guessable); timestamps are timestamptz (UTC).
-- =============================================================================

-- Private schema for helpers. It is NOT in PostgREST's exposed schemas, so its
-- functions cannot be called over the REST API; RLS policies still use them.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Enumerations (PRD §7.1, §3.1)                                    [FR-006]
-- -----------------------------------------------------------------------------
create type public.member_role as enum ('admin', 'reviewer', 'member');
create type public.membership_status as enum ('active', 'deactivated');
create type public.task_status as enum (
  'draft', 'assigned', 'in_progress', 'submitted',
  'changes_requested', 'approved', 'cancelled'
);
create type public.task_priority as enum ('low', 'medium', 'high', 'urgent');
create type public.report_status as enum ('open', 'closed');
create type public.comment_kind as enum ('comment', 'progress', 'deliverable_link');

-- -----------------------------------------------------------------------------
-- Organizations & people                                           [FR-002]
-- -----------------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  timezone    text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  created_at  timestamptz not null default now()
);

create table public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  email       text not null check (char_length(email) <= 320),
  full_name   text not null default '' check (char_length(full_name) <= 120),
  is_active   boolean not null default true,
  -- PRD §13 "respect user notification preferences"; external channels off by default.
  notify_email boolean not null default false,
  created_at  timestamptz not null default now()
);

create table public.memberships (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  user_id          uuid not null references public.profiles (user_id) on delete restrict,
  role             public.member_role not null default 'member',
  status           public.membership_status not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id) where status = 'active';

create table public.invitations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  email            text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role             public.member_role not null default 'member',
  invited_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '7 days',
  accepted_at      timestamptz,
  revoked_at       timestamptz
);
-- One pending invitation per org/email.
create unique index invitations_pending_uidx on public.invitations (organization_id, email)
  where accepted_at is null and revoked_at is null;

create table public.projects (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  name             text not null check (char_length(name) between 1 and 120),
  status           text not null default 'active' check (status in ('active', 'archived')),
  created_at       timestamptz not null default now(),
  unique (organization_id, id)
);

-- -----------------------------------------------------------------------------
-- Tasks                                                    [FR-003 FR-004 FR-006]
-- -----------------------------------------------------------------------------
create table public.tasks (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete restrict,
  project_id           uuid,
  title                text not null check (char_length(title) between 1 and 200),
  description          text not null default '' check (char_length(description) <= 10000),
  expected_output      text not null default '' check (char_length(expected_output) <= 4000),
  acceptance_criteria  text not null default '' check (char_length(acceptance_criteria) <= 4000),
  created_by           uuid not null references public.profiles (user_id),
  assignee_id          uuid,
  status               public.task_status not null default 'draft',
  priority             public.task_priority not null default 'medium',
  planned_date         date not null,
  due_at               timestamptz,
  -- Authoritative review fields: only ever written by SECURITY DEFINER functions.
  submitted_at         timestamptz,
  approved_at          timestamptz,
  approved_by          uuid references public.profiles (user_id),
  cancelled_reason     text,
  version              integer not null default 1,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- Assignee must be a member of the SAME organization (cross-org assignment impossible).
  foreign key (organization_id, assignee_id)
    references public.memberships (organization_id, user_id) on delete restrict,
  foreign key (organization_id, project_id)
    references public.projects (organization_id, id) on delete restrict,
  -- Structural invariants of the state machine.
  constraint tasks_assignee_required check (status in ('draft', 'cancelled') or assignee_id is not null),
  constraint tasks_approval_fields check (
    (status = 'approved') = (approved_at is not null and approved_by is not null)
  ),
  constraint tasks_cancel_reason check (status <> 'cancelled' or cancelled_reason is not null)
);
create unique index tasks_org_id_uidx on public.tasks (organization_id, id);
create index tasks_org_date_status_idx on public.tasks (organization_id, planned_date, status);
create index tasks_org_assignee_status_idx on public.tasks (organization_id, assignee_id, status);
create index tasks_org_status_due_idx on public.tasks (organization_id, status, due_at);

-- Append-only event history.                                 [FR-004 FR-006 FR-010]
create table public.task_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  task_id          uuid not null references public.tasks (id) on delete restrict,
  actor_id         uuid not null references public.profiles (user_id),
  event_type       text not null check (event_type in (
                     'created', 'updated', 'assigned', 'reassigned', 'started', 'submitted',
                     'approved', 'changes_requested', 'resumed', 'reopened', 'cancelled',
                     'carried_forward', 'comment_added', 'attachment_added')),
  from_status      public.task_status,
  to_status        public.task_status,
  metadata         jsonb not null default '{}'::jsonb,
  -- Client-supplied idempotency key (PRD §7.3). Unique per actor.
  request_id       uuid,
  created_at       timestamptz not null default now()
);
create index task_events_task_idx on public.task_events (task_id, created_at);
create unique index task_events_request_uidx on public.task_events (actor_id, request_id)
  where request_id is not null;

create table public.task_comments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  task_id          uuid not null references public.tasks (id) on delete restrict,
  author_id        uuid not null references public.profiles (user_id),
  kind             public.comment_kind not null default 'comment',
  body             text not null check (char_length(body) between 1 and 5000),
  url              text check (url is null or (char_length(url) <= 2000 and url ~ '^https://')),
  created_at       timestamptz not null default now()
);
create index task_comments_task_idx on public.task_comments (task_id, created_at);

-- File metadata only; file bytes live in the private Storage bucket. [FR-014]
create table public.task_attachments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  task_id          uuid not null references public.tasks (id) on delete restrict,
  uploaded_by      uuid not null references public.profiles (user_id),
  storage_path     text not null unique check (char_length(storage_path) <= 512),
  filename         text not null check (char_length(filename) between 1 and 255),
  content_type     text not null,
  size_bytes       bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  created_at       timestamptz not null default now()
);
create index task_attachments_task_idx on public.task_attachments (task_id);

-- -----------------------------------------------------------------------------
-- Notifications + durable outbox                                 [FR-008 FR-015]
-- -----------------------------------------------------------------------------
create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  recipient_id     uuid not null references public.profiles (user_id),
  task_id          uuid references public.tasks (id) on delete restrict,
  report_id        uuid,
  type             text not null check (type in (
                     'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
                     'changes_requested', 'task_reopened', 'task_cancelled',
                     'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened')),
  payload          jsonb not null default '{}'::jsonb,
  -- Prevents duplicate reminders / notifications for retried jobs.
  dedupe_key       text unique,
  created_at       timestamptz not null default now(),
  read_at          timestamptz
);
create index notifications_recipient_idx on public.notifications (recipient_id, created_at desc);
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null;

create table public.notification_deliveries (
  id               uuid primary key default gen_random_uuid(),
  notification_id  uuid not null references public.notifications (id) on delete cascade,
  channel          text not null check (channel in ('email', 'push')),
  status           text not null default 'pending' check (status in ('pending', 'sending', 'delivered', 'failed')),
  attempt_count    integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  locked_until     timestamptz,
  delivered_at     timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  unique (notification_id, channel)
);
create index notification_deliveries_due_idx on public.notification_deliveries (next_attempt_at)
  where status in ('pending', 'sending');

-- -----------------------------------------------------------------------------
-- Daily reports + immutable snapshots                         [FR-011 FR-012]
-- -----------------------------------------------------------------------------
create table public.daily_reports (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  report_date      date not null,
  timezone         text not null,
  created_by       uuid not null references public.profiles (user_id),
  summary          text not null default '' check (char_length(summary) <= 10000),
  blockers         text not null default '' check (char_length(blockers) <= 10000),
  notes            text not null default '' check (char_length(notes) <= 10000),
  status           public.report_status not null default 'open',
  -- version increments on every close; snapshots are keyed by (report_id, version).
  version          integer not null default 0,
  metrics          jsonb not null default '{}'::jsonb,
  closed_at        timestamptz,
  closed_by        uuid references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  unique (organization_id, report_date),
  constraint daily_reports_closed_fields check (
    (status = 'closed') = (closed_at is not null and closed_by is not null)
  )
);

create table public.daily_report_tasks (
  id                   uuid primary key default gen_random_uuid(),
  report_id            uuid not null references public.daily_reports (id) on delete restrict,
  report_version       integer not null,
  task_id              uuid not null references public.tasks (id) on delete restrict,
  title                text not null,
  assignee_id          uuid,
  assignee_name        text,
  priority             public.task_priority not null,
  planned_date         date not null,
  due_at               timestamptz,
  end_of_day_status    public.task_status not null,
  submitted_at         timestamptz,
  approved_at          timestamptz,
  was_overdue          boolean not null,
  approved_on_time     boolean,
  carry_forward_date   date,
  created_at           timestamptz not null default now(),
  unique (report_id, report_version, task_id)
);

-- Organization-level audit log for non-task actions.              [FR-010]
create table public.audit_log (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid references public.organizations (id) on delete restrict,
  actor_id         uuid references public.profiles (user_id),
  action           text not null,
  entity_type      text not null,
  entity_id        uuid,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index audit_log_org_idx on public.audit_log (organization_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Integrity triggers                                        [SEC-AUDIT FR-010]
-- -----------------------------------------------------------------------------
create or replace function app.forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'OT403';
end $$;

create trigger task_events_append_only before update or delete on public.task_events
  for each row execute function app.forbid_mutation();
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function app.forbid_mutation();
create trigger daily_report_tasks_append_only before update or delete on public.daily_report_tasks
  for each row execute function app.forbid_mutation();
create trigger task_comments_append_only before update or delete on public.task_comments
  for each row execute function app.forbid_mutation();
-- Truncate bypasses row triggers; block it too.
create trigger task_events_no_truncate before truncate on public.task_events
  for each statement execute function app.forbid_mutation();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function app.forbid_mutation();
create trigger daily_report_tasks_no_truncate before truncate on public.daily_report_tasks
  for each statement execute function app.forbid_mutation();

create or replace function app.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger tasks_touch before update on public.tasks
  for each row execute function app.touch_updated_at();
create trigger memberships_touch before update on public.memberships
  for each row execute function app.touch_updated_at();

-- Server-generated timestamps cannot be back-dated: created_at is always now().
create or replace function app.force_created_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end $$;
create trigger task_events_created_at before insert on public.task_events
  for each row execute function app.force_created_at();
create trigger audit_log_created_at before insert on public.audit_log
  for each row execute function app.force_created_at();

-- Profile row is created for every auth user (email copied from auth).
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, email, full_name)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120)
  )
  on conflict (user_id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- -----------------------------------------------------------------------------
-- Authorization helpers (used by RLS + RPCs)                  [SEC-RLS §3.2]
-- SECURITY DEFINER so policies don't recurse through memberships' own RLS.
-- A user counts only if BOTH profile.is_active and membership.status = active.
-- -----------------------------------------------------------------------------
create or replace function app.role_in(p_org uuid) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select m.role
  from public.memberships m
  join public.profiles p on p.user_id = m.user_id
  where m.organization_id = p_org
    and m.user_id = auth.uid()
    and m.status = 'active'
    and p.is_active
$$;

create or replace function app.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.role_in(p_org) is not null
$$;

create or replace function app.is_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) = 'admin', false)
$$;

-- Admins always review; 'reviewer' is the optional delegated role (PRD §3.1).
create or replace function app.can_review(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) in ('admin', 'reviewer'), false)
$$;

create or replace function app.can_read_task(p_task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task
      and app.is_member(t.organization_id)
      and (app.can_review(t.organization_id) or t.assignee_id = auth.uid())
  )
$$;

create or replace function app.shares_org_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.organization_id = mine.organization_id
    where mine.user_id = auth.uid() and mine.status = 'active'
      and theirs.user_id = p_user
  )
$$;

revoke all on all functions in schema app from public;
grant execute on function app.role_in(uuid), app.is_member(uuid), app.is_admin(uuid),
  app.can_review(uuid), app.can_read_task(uuid), app.shares_org_with(uuid)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Row-level security                                           [SEC-RLS AC-03]
-- -----------------------------------------------------------------------------
alter table public.organizations          enable row level security;
alter table public.profiles               enable row level security;
alter table public.memberships            enable row level security;
alter table public.invitations            enable row level security;
alter table public.projects               enable row level security;
alter table public.tasks                  enable row level security;
alter table public.task_events            enable row level security;
alter table public.task_comments          enable row level security;
alter table public.task_attachments       enable row level security;
alter table public.notifications          enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.daily_reports          enable row level security;
alter table public.daily_report_tasks     enable row level security;
alter table public.audit_log              enable row level security;

-- Clients never write tables directly — only through the RPC layer.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.organizations, public.profiles, public.memberships, public.invitations,
  public.projects, public.tasks, public.task_events, public.task_comments,
  public.task_attachments, public.notifications, public.daily_reports,
  public.daily_report_tasks, public.audit_log
  to authenticated;
-- notification_deliveries: no client grant at all (service role only).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

create policy org_read on public.organizations for select to authenticated
  using (app.is_member(id));

create policy profile_read on public.profiles for select to authenticated
  using (user_id = auth.uid() or app.shares_org_with(user_id));

create policy membership_read on public.memberships for select to authenticated
  using (user_id = auth.uid() or app.is_member(organization_id));

create policy invitation_read on public.invitations for select to authenticated
  using (app.is_admin(organization_id)
         or (email = lower(coalesce(auth.jwt() ->> 'email', '')) and accepted_at is null and revoked_at is null));

create policy project_read on public.projects for select to authenticated
  using (app.is_member(organization_id));

-- Members: only their assigned tasks. Admins/reviewers: whole org.  [§3.2]
create policy task_read on public.tasks for select to authenticated
  using (app.is_member(organization_id)
         and (app.can_review(organization_id) or assignee_id = auth.uid()));

create policy task_event_read on public.task_events for select to authenticated
  using (app.can_read_task(task_id));
create policy task_comment_read on public.task_comments for select to authenticated
  using (app.can_read_task(task_id));
create policy task_attachment_read on public.task_attachments for select to authenticated
  using (app.can_read_task(task_id));

create policy notification_read on public.notifications for select to authenticated
  using (recipient_id = auth.uid() and app.is_member(organization_id));       -- [AC-07]

create policy report_read on public.daily_reports for select to authenticated
  using (app.can_review(organization_id));
create policy report_task_read on public.daily_report_tasks for select to authenticated
  using (exists (select 1 from public.daily_reports r
                 where r.id = report_id and app.can_review(r.organization_id)));

create policy audit_read on public.audit_log for select to authenticated
  using (app.is_admin(organization_id));
