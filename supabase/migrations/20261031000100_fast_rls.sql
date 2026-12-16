-- Faster row security. The read policies called app.is_member()/can_review()
-- once per row (security definer functions can't be inlined), so even a count
-- of 28 tasks took ~40 ms and every realtime change paid the same cost per
-- subscriber. Same rules, written so Postgres looks up "my orgs" once per
-- query (hashed sub-plan) instead of once per row.  Tags: SEC-RLS §16

-- Every org the caller is an active member of (active profile), with role.
-- Same conditions as app.role_in().
create or replace function app.my_org_roles()
returns table (organization_id uuid, role public.member_role)
language sql stable security definer set search_path = '' as $$
  select m.organization_id, m.role
    from public.memberships m
    join public.profiles p on p.user_id = m.user_id
   where m.user_id = auth.uid() and m.status = 'active' and p.is_active
$$;

revoke execute on function app.my_org_roles() from public, anon;
grant execute on function app.my_org_roles() to authenticated, service_role;

-- tasks: member, and reviewer (admin/reviewer, as app.can_review) or assignee
drop policy if exists task_read on public.tasks;
create policy task_read on public.tasks for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
  and (
    organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer'))
    or assignee_id = (select auth.uid())
  )
);

drop policy if exists notification_read on public.notifications;
create policy notification_read on public.notifications for select to authenticated using (
  recipient_id = (select auth.uid()) and deleted_at is null
  and organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists membership_read on public.memberships;
create policy membership_read on public.memberships for select to authenticated using (
  user_id = (select auth.uid())
  or organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select to authenticated using (
  id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists project_read on public.projects;
create policy project_read on public.projects for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists doc_read on public.team_docs;
create policy doc_read on public.team_docs for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists outreach_ids_read on public.outreach_ids;
create policy outreach_ids_read on public.outreach_ids for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists outreach_logs_read on public.outreach_logs;
create policy outreach_logs_read on public.outreach_logs for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
);

drop policy if exists report_read on public.daily_reports;
create policy report_read on public.daily_reports for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer'))
);

drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role = 'admin')
);

drop policy if exists help_read on public.help_requests;
create policy help_read on public.help_requests for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r)
  and (
    (select auth.uid()) in (requester_id, helper_id)
    or organization_id in (select r.organization_id from app.my_org_roles() r where r.role = 'admin')
  )
);

-- Speeds up the per-page unread count and the "my notifications" list.
create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_id, created_at desc) where read_at is null and deleted_at is null;
