-- See which devices get your alerts (and remove old ones), plus undo for a
-- deleted notification.  Tags: FR-008

alter table public.push_subscriptions add column device text check (char_length(device) <= 80);

drop function public.save_push_subscription(text, text, text);
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform app.fail('OT401', 'sign in required'); end if;
  if not exists (select 1 from public.profiles where user_id = v_uid and is_active) then
    perform app.fail('OT403', 'account is not active');
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (v_uid, p_endpoint, p_p256dh, p_auth, nullif(left(btrim(coalesce(p_device, '')), 80), ''))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        device = coalesce(excluded.device, public.push_subscriptions.device), last_seen_at = now();
  -- Keep at most 10 devices per person (oldest dropped).
  delete from public.push_subscriptions
   where user_id = v_uid and id not in (
     select id from public.push_subscriptions where user_id = v_uid order by last_seen_at desc limit 10);
end $$;

-- Your own devices only. The endpoint is returned so the browser can tell
-- which row is "this device"; it is useless for sending without the server's
-- VAPID key.
create or replace function public.my_push_devices()
returns table (endpoint text, device text, created_at timestamptz, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.endpoint, s.device, s.created_at, s.last_seen_at
    from public.push_subscriptions s where s.user_id = auth.uid() order by s.last_seen_at desc
$$;

create or replace function public.restore_notification(p_notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_uid();
  update public.notifications set deleted_at = null
   where id = p_notification_id and recipient_id = auth.uid() and deleted_at is not null;
  if not found then perform app.fail('OT404', 'notification not found'); end if;
end $$;

revoke execute on function
  public.save_push_subscription(text, text, text, text),
  public.my_push_devices(),
  public.restore_notification(uuid)
from public, anon;
grant execute on function
  public.save_push_subscription(text, text, text, text),
  public.my_push_devices(),
  public.restore_notification(uuid)
to authenticated;
