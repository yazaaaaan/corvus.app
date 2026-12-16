-- Meetings: every booking on the organization's Calendly, fetched by the
-- server (works on any Calendly plan; no webhooks). One row per invitee.
-- Replaces the manual lead_meetings from 20261103000200.
-- Confidential (names, emails, answers): admins and reviewers only.
-- Writes: the Calendly sync (service role) and the meeting outcome RPC.
-- Tags: MEETINGS SEC-RLS SEC-PII

drop function if exists public.book_lead_meeting(uuid, text, timestamptz, text);
drop function if exists public.cancel_lead_meeting(uuid);
drop table if exists public.lead_meetings;

create table public.meetings (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete restrict,
  calendly_invitee_uri text not null check (calendly_invitee_uri ~ '^https://api\.calendly\.com/' and char_length(calendly_invitee_uri) <= 300),
  calendly_event_uri   text not null check (char_length(calendly_event_uri) <= 300),
  event_name           text not null default '',
  start_at             timestamptz not null,
  end_at               timestamptz,
  join_url             text not null default '',
  invitee_name         text not null default '',
  invitee_email        text not null default '',
  answers              jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array'),
  utm_source           text not null default '',
  status               text not null default 'booked' check (status in ('booked', 'cancelled')),
  rescheduled          boolean not null default false,
  cancel_reason        text not null default '',
  outcome              text check (outcome in ('held', 'no_show')),
  outcome_by           uuid references public.profiles (user_id),
  booked_at            timestamptz,
  calendly_updated_at  timestamptz,
  synced_at            timestamptz not null default now(),
  unique (organization_id, calendly_invitee_uri)
);
create index meetings_start_idx on public.meetings (organization_id, start_at);
create index meetings_email_idx on public.meetings (organization_id, lower(invitee_email));

-- Which organization the server's Calendly token belongs to, and sync health.
create table public.calendly_sync_state (
  organization_id  uuid primary key references public.organizations (id) on delete restrict,
  -- One Calendly account → one organization.
  singleton        boolean not null default true unique check (singleton),
  linked_by        uuid references public.profiles (user_id),
  linked_at        timestamptz not null default now(),
  account_name     text not null default '',
  last_synced_at   timestamptz,
  last_error       text check (char_length(last_error) <= 500)
);

alter table public.meetings enable row level security;
alter table public.calendly_sync_state enable row level security;
revoke all on public.meetings, public.calendly_sync_state from public, anon, authenticated;
grant select on public.meetings, public.calendly_sync_state to authenticated;
create policy meetings_read on public.meetings for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
create policy calendly_sync_state_read on public.calendly_sync_state for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder',
  'task_reminder', 'review_waiting', 'lead_drafts_waiting', 'lead_reply_hot', 'meeting_booked'));

-- Admin: this organization uses the server's Calendly account.
create or replace function public.link_calendly(p_organization_id uuid) returns public.calendly_sync_state
language plpgsql security definer set search_path = '' as $$
declare s public.calendly_sync_state;
begin
  perform app.require_admin(p_organization_id);
  delete from public.calendly_sync_state where organization_id <> p_organization_id;
  insert into public.calendly_sync_state (organization_id, linked_by) values (p_organization_id, auth.uid())
  on conflict (organization_id) do update set linked_by = excluded.linked_by, linked_at = now()
  returning * into s;
  perform app.audit(p_organization_id, 'calendly.linked', 'organization', p_organization_id);
  return s;
end $$;

-- Sync (service role only): upsert fetched invitees, alert admins about new
-- upcoming bookings once each. p_rows items:
--   {invitee_uri, event_uri, event_name, start_at, end_at, join_url, name, email,
--    answers:[{question, answer}], utm_source, status, rescheduled, cancel_reason,
--    booked_at, updated_at}
create or replace function public.calendly_sync_meetings(p_organization_id uuid, p_rows jsonb, p_account_name text, p_error text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_new jsonb; v_admin record; v_ev jsonb; n int := 0; v_first boolean;
begin
  if not exists (select 1 from public.calendly_sync_state where organization_id = p_organization_id) then
    perform app.fail('OT404', 'Calendly is not linked to this organization');
  end if;
  v_first := (select last_synced_at is null from public.calendly_sync_state where organization_id = p_organization_id);
  if p_error is not null then
    update public.calendly_sync_state set last_error = app.clean(p_error, 500) where organization_id = p_organization_id;
    return jsonb_build_object('error', true);
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    perform app.fail('OT422', 'rows must be a list of at most 5000');
  end if;

  -- New, still-upcoming bookings (for alerts).
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_new
    from jsonb_array_elements(p_rows) x
   where x ->> 'status' = 'booked' and app.yung_ts(x ->> 'start_at') > now()
     and not exists (select 1 from public.meetings m where m.organization_id = p_organization_id and m.calendly_invitee_uri = x ->> 'invitee_uri');

  insert into public.meetings as m (organization_id, calendly_invitee_uri, calendly_event_uri, event_name, start_at, end_at, join_url,
    invitee_name, invitee_email, answers, utm_source, status, rescheduled, cancel_reason, booked_at, calendly_updated_at, synced_at)
  select distinct on (x ->> 'invitee_uri') p_organization_id, x ->> 'invitee_uri', app.clean(x ->> 'event_uri', 300), app.clean(x ->> 'event_name', 200),
         app.yung_ts(x ->> 'start_at'), app.yung_ts(x ->> 'end_at'), app.yung_url(x ->> 'join_url'),
         app.clean(x ->> 'name', 200), lower(app.clean(x ->> 'email', 320)),
         (select coalesce(jsonb_agg(jsonb_build_object('question', app.clean(a ->> 'question', 300), 'answer', app.clean(a ->> 'answer', 2000))), '[]'::jsonb)
            from (select a from jsonb_array_elements(case when jsonb_typeof(x -> 'answers') = 'array' then x -> 'answers' else '[]' end) a
                   where jsonb_typeof(a) = 'object' limit 20) q),
         lower(app.clean(x ->> 'utm_source', 100)),
         case when x ->> 'status' = 'cancelled' then 'cancelled' else 'booked' end,
         coalesce((x ->> 'rescheduled') = 'true', false), app.clean(x ->> 'cancel_reason', 500),
         app.yung_ts(x ->> 'booked_at'), app.yung_ts(x ->> 'updated_at'), now()
    from jsonb_array_elements(p_rows) x
   where x ->> 'invitee_uri' ~ '^https://api\.calendly\.com/' and char_length(x ->> 'invitee_uri') <= 300
     and app.yung_ts(x ->> 'start_at') is not null
  on conflict (organization_id, calendly_invitee_uri) do update set
    calendly_event_uri = excluded.calendly_event_uri, event_name = excluded.event_name, start_at = excluded.start_at,
    end_at = excluded.end_at, join_url = excluded.join_url, invitee_name = excluded.invitee_name,
    invitee_email = excluded.invitee_email, answers = excluded.answers, utm_source = excluded.utm_source,
    status = excluded.status, rescheduled = excluded.rescheduled, cancel_reason = excluded.cancel_reason,
    booked_at = excluded.booked_at, calendly_updated_at = excluded.calendly_updated_at, synced_at = now();

  update public.calendly_sync_state set last_synced_at = now(), last_error = null, account_name = app.clean(p_account_name, 200)
   where organization_id = p_organization_id;

  -- On the very first sync, existing bookings are history, not news.
  if not v_first then
    for v_admin in
      select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
       where m.organization_id = p_organization_id and m.role = 'admin' and m.status = 'active' and p.is_active
    loop
      n := 0;
      for v_ev in select e from jsonb_array_elements(v_new) e loop
        n := n + 1;
        exit when n > 10;
        perform app.notify(p_organization_id, v_admin.user_id, null, 'meeting_booked',
          jsonb_build_object('title', case when lower(v_ev ->> 'utm_source') = 'yung' then 'New meeting booked (from Yung)' else 'New meeting booked' end,
                             'start_at', v_ev ->> 'start_at'),
          'meeting_booked:' || v_admin.user_id || ':' || md5(v_ev ->> 'invitee_uri'));
      end loop;
    end loop;
  end if;

  return jsonb_build_object('rows', jsonb_array_length(p_rows), 'new', jsonb_array_length(v_new));
end $$;

-- Admin/reviewer: how a past meeting went (null clears it).
create or replace function public.set_meeting_outcome(p_id uuid, p_outcome text) returns public.meetings
language plpgsql security definer set search_path = '' as $$
declare m public.meetings;
begin
  perform app.require_uid();
  select * into m from public.meetings where id = p_id for update;
  if not found or not app.can_review(m.organization_id) then perform app.fail('OT404', 'meeting not found'); end if;
  if p_outcome is not null and p_outcome not in ('held', 'no_show') then perform app.fail('OT422', 'unknown outcome'); end if;
  if p_outcome is not null and m.start_at > now() then perform app.fail('OT409', 'this meeting hasn''t happened yet'); end if;
  update public.meetings set outcome = p_outcome, outcome_by = auth.uid() where id = m.id returning * into m;
  perform app.audit(m.organization_id, 'meeting.outcome', 'meeting', m.id, jsonb_build_object('outcome', p_outcome));
  return m;
end $$;

revoke execute on function public.link_calendly(uuid), public.calendly_sync_meetings(uuid, jsonb, text, text),
  public.set_meeting_outcome(uuid, text) from public, anon, authenticated;
grant execute on function public.link_calendly(uuid), public.set_meeting_outcome(uuid, text) to authenticated;
grant execute on function public.calendly_sync_meetings(uuid, jsonb, text, text) to service_role;
