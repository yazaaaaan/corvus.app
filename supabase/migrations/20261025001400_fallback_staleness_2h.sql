-- Alert emails more than 2 hours late are noise, not help: expire queued
-- deliveries after 2 hours (was 12) and only fall back for alerts from the
-- last 2 hours.  Tags: FR-008 §13

create or replace function public.enqueue_unseen_fallbacks(p_after interval default interval '2 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.notification_deliveries
     set status = 'failed', locked_until = null, last_error = 'expired'
   where status in ('pending', 'sending') and created_at < now() - interval '2 hours';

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
