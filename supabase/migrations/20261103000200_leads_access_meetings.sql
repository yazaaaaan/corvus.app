-- Leads: (1) prospect data (names, emails, threads) is for admins and
-- reviewers only, not every member; (2) booked meetings, recorded in OPS
-- because Yung can't see Calendly.  Tags: LEADS SEC-RLS SEC-PII

-- 1) Admins and reviewers only. ---------------------------------------------
drop policy if exists yung_sync_state_read on public.yung_sync_state;
create policy yung_sync_state_read on public.yung_sync_state for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
drop policy if exists lead_companies_read on public.lead_companies;
create policy lead_companies_read on public.lead_companies for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
drop policy if exists lead_prospects_read on public.lead_prospects;
create policy lead_prospects_read on public.lead_prospects for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
drop policy if exists lead_outbox_read on public.lead_outbox;
create policy lead_outbox_read on public.lead_outbox for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
drop policy if exists lead_conversations_read on public.lead_conversations;
create policy lead_conversations_read on public.lead_conversations for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));
drop policy if exists lead_decisions_read on public.lead_decisions;
create policy lead_decisions_read on public.lead_decisions for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));

-- 2) Booked meetings. ---------------------------------------------------------
create table public.lead_meetings (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete restrict,
  prospect_yung_id  text not null check (char_length(prospect_yung_id) between 1 and 64),
  start_at            timestamptz not null,
  note                text not null default '' check (char_length(note) <= 500),
  status              text not null default 'booked' check (status in ('booked', 'cancelled')),
  source              text not null default 'manual' check (source in ('manual', 'calendly')),
  created_by          uuid references public.profiles (user_id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
-- At most one live booking per prospect; booking again moves it.
create unique index lead_meetings_one_booked on public.lead_meetings (organization_id, prospect_yung_id) where status = 'booked';
create index lead_meetings_start_idx on public.lead_meetings (organization_id, start_at desc);

alter table public.lead_meetings enable row level security;
revoke all on public.lead_meetings from public, anon, authenticated;
grant select on public.lead_meetings to authenticated;
create policy lead_meetings_read on public.lead_meetings for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role in ('admin', 'reviewer')));

-- Record (or move) a booked meeting for a prospect Yung found.
create or replace function public.book_lead_meeting(p_organization_id uuid, p_prospect_yung_id text, p_start_at timestamptz, p_note text)
returns public.lead_meetings
language plpgsql security definer set search_path = '' as $$
declare m public.lead_meetings;
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'only admins and reviewers can record meetings'); end if;
  if not exists (select 1 from public.lead_prospects where organization_id = p_organization_id and yung_id = p_prospect_yung_id) then
    perform app.fail('OT404', 'lead not found');
  end if;
  if p_start_at is null or p_start_at < now() - interval '30 days' or p_start_at > now() + interval '365 days' then
    perform app.fail('OT422', 'pick a meeting time within the last 30 days or the next year');
  end if;
  insert into public.lead_meetings (organization_id, prospect_yung_id, start_at, note, created_by)
  values (p_organization_id, p_prospect_yung_id, p_start_at, app.clean(p_note, 500), auth.uid())
  on conflict (organization_id, prospect_yung_id) where status = 'booked'
  do update set start_at = excluded.start_at, note = excluded.note, created_by = excluded.created_by, updated_at = now()
  returning * into m;
  perform app.audit(p_organization_id, 'lead.meeting_booked', 'lead_meeting', m.id, jsonb_build_object('start_at', m.start_at));
  return m;
end $$;

create or replace function public.cancel_lead_meeting(p_id uuid) returns public.lead_meetings
language plpgsql security definer set search_path = '' as $$
declare m public.lead_meetings;
begin
  perform app.require_uid();
  select * into m from public.lead_meetings where id = p_id for update;
  if not found or not app.can_review(m.organization_id) then perform app.fail('OT404', 'meeting not found'); end if;
  if m.status = 'cancelled' then return m; end if;
  update public.lead_meetings set status = 'cancelled', updated_at = now() where id = m.id returning * into m;
  perform app.audit(m.organization_id, 'lead.meeting_cancelled', 'lead_meeting', m.id);
  return m;
end $$;

revoke execute on function public.book_lead_meeting(uuid, text, timestamptz, text), public.cancel_lead_meeting(uuid) from public, anon;
grant execute on function public.book_lead_meeting(uuid, text, timestamptz, text), public.cancel_lead_meeting(uuid) to authenticated;
