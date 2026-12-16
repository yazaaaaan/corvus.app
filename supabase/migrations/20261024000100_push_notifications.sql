-- Notifications that reach people when the app is closed.            [FR-008 §13]
--  * Web Push: one row per browser/device that turned pop-ups on. Written only
--    through RPCs that bind the row to auth.uid(); read only by the service role.
--  * Delivery rule (app.notify): push when the recipient has a registered
--    device, otherwise email as the backup channel (if they keep it enabled).
--  * Email is now on by default; people can still switch it off in Settings.

create table public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (user_id) on delete cascade,
  endpoint      text not null unique check (char_length(endpoint) <= 1000 and endpoint like 'https://%'),
  p256dh        text not null check (char_length(p256dh) between 1 and 200),
  auth          text not null check (char_length(auth) between 1 and 100),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
-- No client grants or policies: browsers register via the RPCs below.
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

alter table public.profiles alter column notify_email set default true;
update public.profiles set notify_email = true where not notify_email;

-- Register (or re-register) this browser for the caller. An endpoint belongs
-- to one browser, so if someone else signs in on it the device moves to them.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform app.fail('OT401', 'sign in required'); end if;
  if not exists (select 1 from public.profiles where user_id = v_uid and is_active) then
    perform app.fail('OT403', 'account is not active');
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, last_seen_at = now();
  -- Keep at most 10 devices per person (oldest dropped).
  delete from public.push_subscriptions
   where user_id = v_uid and id not in (
     select id from public.push_subscriptions where user_id = v_uid order by last_seen_at desc limit 10);
end $$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Same contract as before, plus the push/email channel choice.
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
  if v_id is null or not exists (select 1 from public.profiles where user_id = p_recipient and is_active) then return; end if;

  if exists (select 1 from public.push_subscriptions where user_id = p_recipient) then
    insert into public.notification_deliveries (notification_id, channel) values (v_id, 'push');
  elsif exists (select 1 from public.profiles where user_id = p_recipient and notify_email) then
    insert into public.notification_deliveries (notification_id, channel) values (v_id, 'email');
  end if;
end $$;

-- Return type gains recipient_id/task title, and callers pick which channels
-- they can actually send (so an unconfigured provider leaves rows queued).
drop function public.claim_notification_deliveries(integer);
create function public.claim_notification_deliveries(p_limit integer default 25, p_channels text[] default array['email', 'push'])
returns table (delivery_id uuid, channel text, attempt_count integer, recipient_id uuid, recipient_email text,
               notification_id uuid, notification_type text, payload jsonb, task_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select d.id from public.notification_deliveries d
     where d.status in ('pending', 'sending') and d.next_attempt_at <= now()
       and (d.locked_until is null or d.locked_until < now())
       and d.channel = any (p_channels)
     order by d.next_attempt_at
     limit least(greatest(p_limit, 1), 100)
     for update skip locked
  ), upd as (
    update public.notification_deliveries d
       set status = 'sending', attempt_count = d.attempt_count + 1, locked_until = now() + interval '5 minutes'
      from due where d.id = due.id
    returning d.id, d.channel, d.attempt_count, d.notification_id
  )
  select upd.id, upd.channel, upd.attempt_count, n.recipient_id, p.email, n.id, n.type, n.payload, n.task_id
    from upd join public.notifications n on n.id = upd.notification_id
    join public.profiles p on p.user_id = n.recipient_id;
end $$;

-- Worker helpers (service role only).
create or replace function public.push_targets(p_user uuid)
returns table (endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = '' as $$
  select s.endpoint, s.p256dh, s.auth from public.push_subscriptions s
    join public.profiles p on p.user_id = s.user_id
   where s.user_id = p_user and p.is_active;
$$;

create or replace function public.remove_push_endpoint(p_endpoint text)
returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;

revoke execute on function
  public.save_push_subscription(text, text, text),
  public.delete_push_subscription(text),
  public.claim_notification_deliveries(integer, text[]),
  public.push_targets(uuid),
  public.remove_push_endpoint(text)
from public, anon, authenticated;

grant execute on function
  public.save_push_subscription(text, text, text),
  public.delete_push_subscription(text)
to authenticated;

grant execute on function
  public.claim_notification_deliveries(integer, text[]),
  public.push_targets(uuid),
  public.remove_push_endpoint(text)
to service_role;
