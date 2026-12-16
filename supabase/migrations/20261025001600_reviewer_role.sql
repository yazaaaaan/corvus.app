-- Reviewer is a real role again: reviewers see every task, approve or request
-- changes (never on their own work), reopen approved work, preview reports and
-- get "work submitted" alerts. Creating tasks, closing reports, team and
-- settings stay admin-only.                                      [§3.1 §3.2]

create or replace function app.can_review(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) in ('admin', 'reviewer'), false)
$$;

-- Notify every active admin and reviewer except the actor.
create or replace function app.notify_reviewers(p_task public.tasks, p_type text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = p_task.organization_id and m.status = 'active' and p.is_active
       and m.role in ('admin', 'reviewer') and m.user_id <> auth.uid()
  loop
    perform app.notify(p_task.organization_id, r.user_id, p_task.id, p_type, p_payload);
  end loop;
end $$;
