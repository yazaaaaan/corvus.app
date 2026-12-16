-- A device that shows a push alert reports it with a per-alert signed token
-- (checked by the app), so the receipt works even when the phone's sign-in
-- cookie has expired. Without it the alert looked "unseen" and a duplicate
-- email went out.  Tags: FR-008 §13
create or replace function public.mark_notification_shown_signed(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set displayed_at = now() where id = p_id and displayed_at is null;
$$;

revoke execute on function public.mark_notification_shown_signed(uuid) from public, anon, authenticated;
grant execute on function public.mark_notification_shown_signed(uuid) to service_role;
