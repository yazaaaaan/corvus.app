-- Team meetings: an admin schedules a call (Google Meet / Zoom link + time) and
-- picks who's invited; each invitee gets a notification (in-app, push, email).
-- Visible to the invitees, the organizer and org admins.  Tags: FR-008 §3.2

create table public.team_meetings (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  created_by       uuid not null references public.profiles (user_id),
  title            text not null check (char_length(title) between 1 and 200),
  link             text not null check (char_length(link) <= 2000 and link ~ '^https://[^\s]+$'),
  starts_at        timestamptz not null,
  notes            text not null default '' check (char_length(notes) <= 2000),
  created_at       timestamptz not null default now(),
  cancelled_at     timestamptz
);
create index team_meetings_org_idx on public.team_meetings (organization_id, starts_at);

create table public.team_meeting_invitees (
  meeting_id  uuid not null references public.team_meetings (id) on delete cascade,
  user_id     uuid not null references public.profiles (user_id),
  primary key (meeting_id, user_id)
);
create index team_meeting_invitees_user_idx on public.team_meeting_invitees (user_id);

alter table public.team_meetings         enable row level security;
alter table public.team_meeting_invitees enable row level security;
revoke all on public.team_meetings, public.team_meeting_invitees from public, anon, authenticated;
grant select on public.team_meetings, public.team_meeting_invitees to authenticated;

create or replace function app.can_read_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_meetings mt
     where mt.id = p_meeting and app.is_member(mt.organization_id)
       and (mt.created_by = auth.uid() or app.is_admin(mt.organization_id)
            or exists (select 1 from public.team_meeting_invitees i where i.meeting_id = mt.id and i.user_id = auth.uid()))
  )
$$;

create policy meeting_read on public.team_meetings for select to authenticated
  using (app.can_read_meeting(id));
create policy meeting_invitee_read on public.team_meeting_invitees for select to authenticated
  using (app.can_read_meeting(meeting_id));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled'));

-- "Weekly sync · 28 Oct, 15:30" in the organization's timezone.
create or replace function app.meeting_label(m public.team_meetings) returns text
language sql stable security definer set search_path = '' as $$
  select left(m.title, 120) || ' · ' || to_char(m.starts_at at time zone o.timezone, 'DD Mon, HH24:MI')
    from public.organizations o where o.id = m.organization_id
$$;

create or replace function public.schedule_meeting(
  p_organization_id uuid, p_title text, p_link text, p_starts_at timestamptz,
  p_invitee_ids uuid[], p_notes text default ''
) returns public.team_meetings
language plpgsql security definer set search_path = '' as $$
declare m public.team_meetings; v_title text := btrim(coalesce(p_title, '')); v_link text := btrim(coalesce(p_link, ''));
        v_to uuid; v_label text;
begin
  perform app.require_admin(p_organization_id);
  if v_title = '' then perform app.fail('OT422', 'give the meeting a title'); end if;
  if v_link !~ '^https://[^\s]+$' or char_length(v_link) > 2000 then
    perform app.fail('OT422', 'paste the meeting link (starting with https://)');
  end if;
  if p_starts_at is null or p_starts_at < now() - interval '5 minutes' then
    perform app.fail('OT422', 'pick a time in the future');
  end if;
  if coalesce(cardinality(p_invitee_ids), 0) = 0 then perform app.fail('OT422', 'invite at least one person'); end if;
  foreach v_to in array p_invitee_ids loop
    perform app.require_active_assignee(p_organization_id, v_to);  -- active member of this org
  end loop;

  insert into public.team_meetings (organization_id, created_by, title, link, starts_at, notes)
  values (p_organization_id, auth.uid(), left(v_title, 200), v_link, p_starts_at, left(btrim(coalesce(p_notes, '')), 2000))
  returning * into m;
  insert into public.team_meeting_invitees (meeting_id, user_id)
  select m.id, u from (select distinct unnest(p_invitee_ids) as u) x;

  v_label := app.meeting_label(m);
  for v_to in select user_id from public.team_meeting_invitees where meeting_id = m.id loop
    if v_to <> auth.uid() then
      perform app.notify(p_organization_id, v_to, null, 'meeting_scheduled',
        jsonb_build_object('meeting_id', m.id, 'title', v_label));
    end if;
  end loop;
  perform app.audit(p_organization_id, 'meeting.scheduled', 'team_meeting', m.id, jsonb_build_object('title', m.title, 'starts_at', m.starts_at));
  return m;
end $$;

create or replace function public.cancel_meeting(p_meeting_id uuid) returns public.team_meetings
language plpgsql security definer set search_path = '' as $$
declare m public.team_meetings; v_to uuid; v_label text;
begin
  perform app.require_uid();
  select * into m from public.team_meetings where id = p_meeting_id for update;
  if not found or not app.can_read_meeting(p_meeting_id) then perform app.fail('OT404', 'meeting not found'); end if;
  perform app.require_admin(m.organization_id);
  if m.cancelled_at is not null then return m; end if;
  update public.team_meetings set cancelled_at = now() where id = m.id returning * into m;
  v_label := app.meeting_label(m);
  for v_to in select user_id from public.team_meeting_invitees where meeting_id = m.id loop
    if v_to <> auth.uid() then
      perform app.notify(m.organization_id, v_to, null, 'meeting_cancelled',
        jsonb_build_object('meeting_id', m.id, 'title', v_label));
    end if;
  end loop;
  perform app.audit(m.organization_id, 'meeting.cancelled', 'team_meeting', m.id, jsonb_build_object('title', m.title));
  return m;
end $$;

revoke execute on function
  public.schedule_meeting(uuid, text, text, timestamptz, uuid[], text),
  public.cancel_meeting(uuid)
from public, anon;
grant execute on function
  public.schedule_meeting(uuid, text, text, timestamptz, uuid[], text),
  public.cancel_meeting(uuid)
to authenticated;
grant execute on function app.can_read_meeting(uuid), app.meeting_label(public.team_meetings) to authenticated, service_role;
