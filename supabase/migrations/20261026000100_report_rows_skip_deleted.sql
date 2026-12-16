-- Deleted (archived) tasks no longer count toward a day's report, so the live
-- dashboard starts empty once those tasks are gone. Tasks archived by closing
-- that same day still count, so the closed snapshot and a re-close after a
-- reopen keep the full plan.  Tags: FR-011 FR-013

create or replace function app.report_task_rows(p_org uuid, p_date date, p_as_of timestamptz)
returns table (
  task_id uuid, title text, assignee_id uuid, assignee_name text, priority public.task_priority,
  planned_date date, due_at timestamptz, status public.task_status, submitted_at timestamptz,
  approved_at timestamptz, was_overdue boolean, approved_on_time boolean
)
language sql stable security definer set search_path = '' as $$
  select t.id, t.title, t.assignee_id, nullif(coalesce(nullif(p.full_name, ''), p.email), ''), t.priority,
         t.planned_date, t.due_at, t.status, t.submitted_at, t.approved_at,
         (t.due_at is not null and t.due_at < p_as_of and t.status not in ('approved', 'cancelled', 'submitted')),
         case when t.status = 'approved' and t.due_at is not null then t.approved_at <= t.due_at end
  from public.tasks t
  left join public.profiles p on p.user_id = t.assignee_id
  where t.organization_id = p_org and t.planned_date = p_date
    and (t.archived_at is null
         or exists (select 1 from public.task_events e
                     where e.task_id = t.id and e.event_type = 'archived'
                       and e.metadata ->> 'reason' = 'day closed'
                       and e.metadata ->> 'report_date' = p_date::text))
  order by t.priority desc, t.due_at nulls last, t.created_at
$$;
