-- Two interfaces: admin (dashboard, approvals, reports, review) and team.
-- Reviewing, org-wide task visibility, reports and "submitted" alerts become
-- admin-only. The 'reviewer' role value is kept for existing rows but now has
-- exactly the same rights as 'member'.                          [§3.1 §3.2]

create or replace function app.can_review(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) = 'admin', false)
$$;

-- Notify every active admin except the actor.
create or replace function app.notify_reviewers(p_task public.tasks, p_type text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = p_task.organization_id and m.status = 'active' and p.is_active
       and m.role = 'admin' and m.user_id <> auth.uid()
  loop
    perform app.notify(p_task.organization_id, r.user_id, p_task.id, p_type, p_payload);
  end loop;
end $$;
