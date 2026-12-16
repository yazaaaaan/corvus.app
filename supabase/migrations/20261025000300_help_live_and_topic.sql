-- Help: live updates + a free-text "about" when it isn't one of your tasks.
-- Tags: team help FR-009

-- Realtime: RLS still applies to postgres_changes subscribers (help_read /
-- help_reply_read), so people only receive threads they may read.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.help_requests, public.help_replies;
  end if;
end $$;

-- task_title now holds "what this is about": the task's title, or the
-- asker's own short topic.
drop function public.ask_for_help(uuid, uuid, text, uuid);
create function public.ask_for_help(p_organization_id uuid, p_helper_id uuid, p_message text,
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
  end if;
  insert into public.help_requests (organization_id, requester_id, helper_id, task_id, task_title, message)
  values (p_organization_id, v_uid, p_helper_id, p_task_id, v_title, left(v_msg, 2000))
  returning * into h;
  perform app.notify(p_organization_id, p_helper_id, null, 'help_requested',
    jsonb_build_object('help_id', h.id, 'title', app.display_name(v_uid) || ': ' || left(v_msg, 120)));
  return h;
end $$;

revoke execute on function public.ask_for_help(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.ask_for_help(uuid, uuid, text, uuid, text) to authenticated;
