-- Ask a teammate for help (short threads) + deleting your own notifications.
-- Tags: FR-008 §3.2

-- -----------------------------------------------------------------------------
-- Help requests                                                  [team help]
-- Visible to the person asking, the person asked, and org admins. A linked
-- task is copied as a title only: the helper may not be allowed to read it.
-- -----------------------------------------------------------------------------
create table public.help_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  requester_id     uuid not null references public.profiles (user_id),
  helper_id        uuid not null references public.profiles (user_id),
  task_id          uuid references public.tasks (id) on delete set null,
  task_title       text check (char_length(task_title) <= 200),
  message          text not null check (char_length(message) between 1 and 2000),
  status           text not null default 'open' check (status in ('open', 'solved')),
  created_at       timestamptz not null default now(),
  solved_at        timestamptz,
  solved_by        uuid references public.profiles (user_id),
  constraint help_not_self check (requester_id <> helper_id),
  constraint help_solved_fields check ((status = 'solved') = (solved_at is not null))
);
create index help_requests_org_idx on public.help_requests (organization_id, created_at desc);
create index help_requests_requester_idx on public.help_requests (requester_id);
create index help_requests_helper_idx on public.help_requests (helper_id);

create table public.help_replies (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.help_requests (id) on delete cascade,
  author_id   uuid not null references public.profiles (user_id),
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index help_replies_request_idx on public.help_replies (request_id, created_at);

alter table public.help_requests enable row level security;
alter table public.help_replies  enable row level security;
revoke all on public.help_requests, public.help_replies from public, anon, authenticated;
grant select on public.help_requests, public.help_replies to authenticated;

create or replace function app.can_read_help(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.help_requests h
     where h.id = p_request and app.is_member(h.organization_id)
       and (auth.uid() in (h.requester_id, h.helper_id) or app.is_admin(h.organization_id))
  )
$$;

create policy help_read on public.help_requests for select to authenticated
  using (app.is_member(organization_id)
         and (auth.uid() in (requester_id, helper_id) or app.is_admin(organization_id)));
create policy help_reply_read on public.help_replies for select to authenticated
  using (app.can_read_help(request_id));

-- New notification types.
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved'));

create or replace function app.display_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(full_name, ''), email, 'A teammate') from public.profiles where user_id = p_user
$$;

create or replace function public.ask_for_help(p_organization_id uuid, p_helper_id uuid, p_message text, p_task_id uuid default null)
returns public.help_requests
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid(); v_title text; h public.help_requests; v_msg text := btrim(coalesce(p_message, ''));
begin
  perform app.require_member(p_organization_id);
  if v_msg = '' then perform app.fail('OT422', 'say what you need help with'); end if;
  if p_helper_id = v_uid then perform app.fail('OT422', 'choose someone other than yourself'); end if;
  perform app.require_active_assignee(p_organization_id, p_helper_id); -- active member of this org
  if p_task_id is not null then
    select title into v_title from public.tasks where id = p_task_id and organization_id = p_organization_id;
    if not found or not app.can_read_task(p_task_id) then perform app.fail('OT404', 'task not found'); end if;
  end if;
  insert into public.help_requests (organization_id, requester_id, helper_id, task_id, task_title, message)
  values (p_organization_id, v_uid, p_helper_id, p_task_id, v_title, left(v_msg, 2000))
  returning * into h;
  perform app.notify(p_organization_id, p_helper_id, null, 'help_requested',
    jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_msg, 120)));
  return h;
end $$;

create or replace function public.reply_to_help(p_request_id uuid, p_body text)
returns public.help_replies
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid(); h public.help_requests; r public.help_replies; v_body text := btrim(coalesce(p_body, '')); v_to uuid;
begin
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if v_body = '' then perform app.fail('OT422', 'write a reply'); end if;
  insert into public.help_replies (request_id, author_id, body) values (h.id, v_uid, left(v_body, 2000)) returning * into r;
  -- Tell the other side(s) of the conversation.
  foreach v_to in array array[h.requester_id, h.helper_id] loop
    if v_to <> v_uid then
      perform app.notify(h.organization_id, v_to, null, 'help_replied',
        jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_body, 120)));
    end if;
  end loop;
  return r;
end $$;

create or replace function public.set_help_status(p_request_id uuid, p_solved boolean)
returns public.help_requests
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid(); h public.help_requests; v_to uuid;
begin
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if v_uid not in (h.requester_id, h.helper_id) and not app.is_admin(h.organization_id) then
    perform app.fail('OT403', 'only the people involved can change this');
  end if;
  if p_solved and h.status = 'open' then
    update public.help_requests set status = 'solved', solved_at = now(), solved_by = v_uid where id = h.id returning * into h;
    foreach v_to in array array[h.requester_id, h.helper_id] loop
      if v_to <> v_uid then
        perform app.notify(h.organization_id, v_to, null, 'help_solved',
          jsonb_build_object('help_id', h.id, 'title', left(h.message, 120)));
      end if;
    end loop;
  elsif not p_solved and h.status = 'solved' then
    update public.help_requests set status = 'open', solved_at = null, solved_by = null where id = h.id returning * into h;
  end if;
  return h;
end $$;

-- -----------------------------------------------------------------------------
-- Deleting notifications: hidden (not erased) so deduplicated reminders are not
-- re-created by the next cron run.
-- -----------------------------------------------------------------------------
alter table public.notifications add column deleted_at timestamptz;
drop policy notification_read on public.notifications;
create policy notification_read on public.notifications for select to authenticated
  using (recipient_id = auth.uid() and deleted_at is null and app.is_member(organization_id));   -- [AC-07]

create or replace function public.delete_notification(p_notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_uid();
  update public.notifications set deleted_at = now(), read_at = coalesce(read_at, now())
   where id = p_notification_id and recipient_id = auth.uid() and deleted_at is null;
  if not found then perform app.fail('OT404', 'notification not found'); end if;
end $$;

create or replace function public.delete_read_notifications() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform app.require_uid();
  update public.notifications set deleted_at = now()
   where recipient_id = auth.uid() and read_at is not null and deleted_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function
  public.ask_for_help(uuid, uuid, text, uuid),
  public.reply_to_help(uuid, text),
  public.set_help_status(uuid, boolean),
  public.delete_notification(uuid),
  public.delete_read_notifications()
from public, anon;
grant execute on function
  public.ask_for_help(uuid, uuid, text, uuid),
  public.reply_to_help(uuid, text),
  public.set_help_status(uuid, boolean),
  public.delete_notification(uuid),
  public.delete_read_notifications()
to authenticated;
grant execute on function app.can_read_help(uuid), app.display_name(uuid) to authenticated, service_role;
