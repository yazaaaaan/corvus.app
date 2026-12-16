-- Help: authors can edit/delete what they sent; every request says what it's
-- about.  Tags: team help
--  * Replies: edited_at shown as "(edited)"; deleting wipes the text and keeps a
--    "Message deleted" placeholder so the thread still reads in order.
--  * Requests: the asker can edit the message or delete the whole request.

alter table public.help_requests add column edited_at timestamptz;
alter table public.help_replies add column edited_at timestamptz, add column deleted_at timestamptz;
alter table public.help_replies drop constraint help_replies_body_check;
alter table public.help_replies add constraint help_replies_body_check check (
  (deleted_at is null and char_length(body) between 1 and 2000) or (deleted_at is not null and body = ''));

create or replace function public.edit_help_reply(p_reply_id uuid, p_body text)
returns public.help_replies
language plpgsql security definer set search_path = '' as $$
declare r public.help_replies; v_body text := btrim(coalesce(p_body, ''));
begin
  perform app.require_uid();
  select * into r from public.help_replies where id = p_reply_id for update;
  if not found or not app.can_read_help(r.request_id) then perform app.fail('OT404', 'message not found'); end if;
  if r.author_id <> auth.uid() then perform app.fail('OT403', 'you can only edit your own messages'); end if;
  if r.deleted_at is not null then perform app.fail('OT409', 'this message was deleted'); end if;
  if v_body = '' then perform app.fail('OT422', 'write a message'); end if;
  update public.help_replies set body = left(v_body, 2000), edited_at = now() where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.delete_help_reply(p_reply_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.help_replies;
begin
  perform app.require_uid();
  select * into r from public.help_replies where id = p_reply_id for update;
  if not found or not app.can_read_help(r.request_id) then perform app.fail('OT404', 'message not found'); end if;
  if r.author_id <> auth.uid() then perform app.fail('OT403', 'you can only delete your own messages'); end if;
  update public.help_replies set body = '', deleted_at = coalesce(deleted_at, now()) where id = r.id;
end $$;

create or replace function public.edit_help_request(p_request_id uuid, p_message text)
returns public.help_requests
language plpgsql security definer set search_path = '' as $$
declare h public.help_requests; v_msg text := btrim(coalesce(p_message, ''));
begin
  perform app.require_uid();
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if h.requester_id <> auth.uid() then perform app.fail('OT403', 'only the person who asked can edit this'); end if;
  if v_msg = '' then perform app.fail('OT422', 'say what you need help with'); end if;
  update public.help_requests set message = left(v_msg, 2000), edited_at = now() where id = h.id returning * into h;
  return h;
end $$;

create or replace function public.delete_help_request(p_request_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare h public.help_requests;
begin
  perform app.require_uid();
  select * into h from public.help_requests where id = p_request_id for update;
  if not found or not app.can_read_help(p_request_id) then perform app.fail('OT404', 'help request not found'); end if;
  if h.requester_id <> auth.uid() then perform app.fail('OT403', 'only the person who asked can delete this'); end if;
  delete from public.help_requests where id = h.id; -- replies cascade
end $$;

-- Every request is about something: one of your tasks or a topic you type.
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
  else
    v_title := nullif(left(btrim(coalesce(p_about, '')), 200), '');
    if v_title is null then perform app.fail('OT422', 'say what it is about'); end if;
  end if;
  insert into public.help_requests (organization_id, requester_id, helper_id, task_id, task_title, message)
  values (p_organization_id, v_uid, p_helper_id, p_task_id, v_title, left(v_msg, 2000))
  returning * into h;
  perform app.notify(p_organization_id, p_helper_id, null, 'help_requested',
    jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_msg, 120)));
  return h;
end $$;

revoke execute on function
  public.edit_help_reply(uuid, text), public.delete_help_reply(uuid),
  public.edit_help_request(uuid, text), public.delete_help_request(uuid)
from public, anon;
grant execute on function
  public.edit_help_reply(uuid, text), public.delete_help_reply(uuid),
  public.edit_help_request(uuid, text), public.delete_help_request(uuid)
to authenticated;
