-- "Sync now" for Yung. OPS can't reach the laptop, so the button leaves a
-- request; the laptop's sync script checks for one every 10 s (a cheap,
-- read-only call) and pushes a fresh snapshot at once. The same check also
-- picks up new approvals, so they reach Yung within seconds.
-- The request only asks for a sync: it never starts, stops or changes Yung.
-- Tags: LEADS SEC-AUTHZ

alter table public.yung_sync_state add column sync_requested_at timestamptz;

-- Admins and reviewers (who can see Leads). At most one request per 10 s.
create or replace function public.request_yung_sync(p_organization_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_state public.yung_sync_state;
begin
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'admins and reviewers only'); end if;
  select * into v_state from public.yung_sync_state where organization_id = p_organization_id for update;
  if not found then perform app.fail('OT404', 'Yung has not synced with OPS yet'); end if;
  if v_state.sync_requested_at is null or v_state.sync_requested_at < now() - interval '10 seconds' then
    update public.yung_sync_state set sync_requested_at = now() where organization_id = p_organization_id
      returning * into v_state;
  end if;
  return jsonb_build_object('requested_at', v_state.sync_requested_at, 'last_push_at', v_state.last_push_at);
end $$;
revoke all on function public.request_yung_sync(uuid) from public, anon;
grant execute on function public.request_yung_sync(uuid) to authenticated;

-- The sync script's 10-second check (sync key). Read-only: unlike the other
-- key calls it doesn't touch the key's last-used time, so polling writes nothing.
create or replace function public.yung_sync_poll(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid; v_state public.yung_sync_state; v_queued int;
begin
  if p_key is null or char_length(p_key) not between 20 and 200 then perform app.fail('OT401', 'invalid sync key'); end if;
  select k.organization_id into v_org from public.yung_sync_keys k
   where k.key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and k.revoked_at is null;
  if v_org is null then perform app.fail('OT401', 'invalid sync key'); end if;
  select * into v_state from public.yung_sync_state where organization_id = v_org;
  select count(*) into v_queued from public.lead_decisions where organization_id = v_org and state = 'queued';
  return jsonb_build_object(
    'sync_requested', v_state.sync_requested_at is not null
      and (v_state.last_push_at is null or v_state.sync_requested_at > v_state.last_push_at),
    'decisions', v_queued);
end $$;
revoke all on function public.yung_sync_poll(text) from public;
grant execute on function public.yung_sync_poll(text) to anon;
