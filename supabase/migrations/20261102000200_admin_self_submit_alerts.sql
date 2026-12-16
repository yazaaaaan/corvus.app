-- Admins review their own work, so they also get the "work submitted" alert
-- and the waiting reminders for it. Reviewers still never do: they cannot
-- approve their own tasks.                                        [§3.2 FR-007]

create or replace function app.notify_reviewers(p_task public.tasks, p_type text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = p_task.organization_id and m.status = 'active' and p.is_active
       and m.role in ('admin', 'reviewer')
       and (m.user_id is distinct from auth.uid() or m.role = 'admin')
  loop
    perform app.notify(p_task.organization_id, r.user_id, p_task.id, p_type, p_payload);
  end loop;
end $$;

create or replace function public.enqueue_review_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select t.id, t.organization_id, t.title, t.submitted_at, m.user_id,
           'review_waiting:' || t.id || ':' || extract(epoch from t.submitted_at)::bigint || ':'
             || case when t.submitted_at <= now() - interval '4 hours' then 2 else 1 end || ':' || m.user_id as key
      from public.tasks t
      join public.organizations o on o.id = t.organization_id
      join public.memberships m on m.organization_id = t.organization_id and m.status = 'active' and m.role in ('admin', 'reviewer')
      join public.profiles p on p.user_id = m.user_id and p.is_active
     where t.status = 'submitted' and t.archived_at is null
       and t.submitted_at <= now() - interval '1 hour'
       and t.submitted_at > now() - interval '3 days'
       and (m.user_id is distinct from t.assignee_id or m.role = 'admin')
       and extract(hour from now() at time zone o.timezone) between 8 and 21
  loop
    -- One per stage, per submission (a resubmission starts over).
    if not exists (select 1 from public.notifications x
                    where x.dedupe_key = r.key) then
      perform app.notify(r.organization_id, r.user_id, r.id, 'review_waiting',
        jsonb_build_object('title', r.title, 'submitted_at', r.submitted_at),
        r.key);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

revoke execute on function public.enqueue_review_reminders() from public, anon, authenticated;
grant execute on function public.enqueue_review_reminders() to service_role;
