-- Help: read receipts, reopen alerts, deleting solved conversations, and an
-- optional free-text "about" again.  Tags: team help FR-008

-- Read receipts: when each participant last opened the thread.
alter table public.help_requests
  add column requester_read_at timestamptz,
  add column helper_read_at timestamptz;

create or replace function public.mark_help_read(p_request_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid();
begin
  update public.help_requests
     set requester_read_at = case when requester_id = v_uid then now() else requester_read_at end,
         helper_read_at    = case when helper_id    = v_uid then now() else helper_read_at end
   where id = p_request_id and v_uid in (requester_id, helper_id);
  -- Admins viewing someone else's thread do not count as "seen".
end $$;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened'));

-- Solved and reopened both tell the other side.
create or replace function public.set_help_status(p_request_id uuid, p_solved boolean)
returns public.help_requests
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid(); h public.help_requests; v_to uuid; v_type text;
begin
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if v_uid not in (h.requester_id, h.helper_id) and not app.is_admin(h.organization_id) then
    perform app.fail('OT403', 'only the people involved can change this');
  end if;
  if p_solved and h.status = 'open' then
    update public.help_requests set status = 'solved', solved_at = now(), solved_by = v_uid where id = h.id returning * into h;
    v_type := 'help_solved';
  elsif not p_solved and h.status = 'solved' then
    update public.help_requests set status = 'open', solved_at = null, solved_by = null where id = h.id returning * into h;
    v_type := 'help_reopened';
  end if;
  if v_type is not null then
    foreach v_to in array array[h.requester_id, h.helper_id] loop
      if v_to <> v_uid then
        perform app.notify(h.organization_id, v_to, null, v_type,
          jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || coalesce(h.task_title, left(h.message, 120))));
      end if;
    end loop;
  end if;
  return h;
end $$;

-- The asker can delete any time; once solved, either person (or an admin)
-- can delete the conversation.
create or replace function public.delete_help_request(p_request_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare h public.help_requests; v_uid uuid := app.require_uid();
begin
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if not (v_uid = h.requester_id
          or (h.status = 'solved' and (v_uid = h.helper_id or app.is_admin(h.organization_id)))) then
    perform app.fail('OT403', 'only the person who asked can delete an open request');
  end if;
  delete from public.help_requests where id = h.id; -- replies cascade
end $$;

-- "About" is optional again: a task's title, a typed topic, or nothing.
create or replace function public.ask_for_help(p_organization_id uuid, p_helper_id uuid, p_message text,
                                               p_task_id uuid default null, p_about text default null)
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
  v_title := coalesce(nullif(left(btrim(coalesce(p_about, '')), 200), ''), v_title);
  insert into public.help_requests (organization_id, requester_id, helper_id, task_id, task_title, message, requester_read_at)
  values (p_organization_id, v_uid, p_helper_id, p_task_id, v_title, left(v_msg, 2000), now())
  returning * into h;
  perform app.notify(p_organization_id, p_helper_id, null, 'help_requested',
    jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_msg, 120)));
  return h;
end $$;

-- Sending a reply means you have seen the thread.
create or replace function public.reply_to_help(p_request_id uuid, p_body text)
returns public.help_replies
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_uid(); h public.help_requests; r public.help_replies; v_body text := btrim(coalesce(p_body, '')); v_to uuid;
begin
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if v_body = '' then perform app.fail('OT422', 'write a reply'); end if;
  insert into public.help_replies (request_id, author_id, body) values (h.id, v_uid, left(v_body, 2000)) returning * into r;
  perform public.mark_help_read(h.id);
  foreach v_to in array array[h.requester_id, h.helper_id] loop
    if v_to <> v_uid then
      perform app.notify(h.organization_id, v_to, null, 'help_replied',
        jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_body, 120)));
    end if;
  end loop;
  return r;
end $$;

revoke execute on function public.mark_help_read(uuid) from public, anon;
grant execute on function public.mark_help_read(uuid) to authenticated;
