-- Never email about an alert more than 2 hours old — measured from when the
-- alert was created, not when the delivery was queued (a fallback queued
-- late could otherwise send a stale alert).  Tags: FR-008 §13

create or replace function public.enqueue_unseen_fallbacks(p_after interval default interval '2 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.notification_deliveries d
     set status = 'failed', locked_until = null, last_error = 'expired'
    from public.notifications nt
   where nt.id = d.notification_id and d.status in ('pending', 'sending')
     and (d.created_at < now() - interval '2 hours' or nt.created_at < now() - interval '2 hours');

  insert into public.notification_deliveries (notification_id, channel)
  select n.id, 'email'
    from public.notifications n
    join public.profiles p on p.user_id = n.recipient_id
   where n.created_at < now() - p_after
     and n.created_at > now() - interval '2 hours'
     and n.displayed_at is null and n.read_at is null and n.deleted_at is null
     and p.is_active and p.notify_email
     and exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'push')
     and not exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'email')
  on conflict (notification_id, channel) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Same rule where deliveries are picked up for sending (also used right after
-- each action, not only by the scheduler): stale alerts are never claimed.
create or replace function public.claim_notification_deliveries(p_limit integer default 25, p_channels text[] default array['email', 'push'])
returns table (delivery_id uuid, channel text, attempt_count integer, recipient_id uuid, recipient_email text,
               notification_id uuid, notification_type text, payload jsonb, task_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select d.id from public.notification_deliveries d
      join public.notifications nt on nt.id = d.notification_id
     where d.status in ('pending', 'sending') and d.next_attempt_at <= now()
       and (d.locked_until is null or d.locked_until < now())
       and d.channel = any (p_channels)
       and (d.channel <> 'email' or nt.created_at > now() - interval '2 hours')
     order by d.next_attempt_at
     limit least(greatest(p_limit, 1), 100)
     for update of d skip locked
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
