-- Outreach tracker: the team's LinkedIn outreach IDs and their daily numbers.
-- An ID is someone's LinkedIn profile (often not an app user); an operator
-- logs its numbers each day. Every active member can read and log; admins add,
-- edit and pause/retire IDs. Writes only through the functions below.
-- Never store passwords here: only where the password is kept.
-- Tags: SEC-AUTHZ SEC-INPUT

create table public.outreach_ids (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete restrict,
  code               text not null check (code ~ '^ATM-[0-9]{2,4}$'),
  person             text not null check (char_length(person) between 1 and 120),
  profile_url        text not null default '' check (profile_url = '' or (profile_url ~ '^https://[^\s]+$' and char_length(profile_url) <= 2000)),
  login_email        text not null default '' check (char_length(login_email) <= 320),
  password_location  text not null default '' check (char_length(password_location) <= 200),
  market             text not null check (char_length(market) between 1 and 60),
  niche              text not null check (char_length(niche) between 1 and 60),
  saved_search       text not null default '' check (char_length(saved_search) <= 200),
  daily_target       int  not null default 15 check (daily_target between 0 and 1000),
  notes              text not null default '' check (char_length(notes) <= 2000),
  status             text not null default 'active' check (status in ('active', 'restricted', 'banned', 'retired')),
  status_since       date not null default current_date,
  created_by         uuid not null references public.profiles (user_id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organization_id, code)
);

create table public.outreach_logs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  outreach_id      uuid not null references public.outreach_ids (id) on delete cascade,
  log_date         date not null,
  sent             int not null default 0 check (sent between 0 and 1000),
  accepted         int not null default 0 check (accepted between 0 and 1000),
  messages         int not null default 0 check (messages between 0 and 1000),
  replies          int not null default 0 check (replies between 0 and 1000),
  positive         int not null default 0 check (positive between 0 and 1000),
  followups        int not null default 0 check (followups between 0 and 1000),
  comments         int not null default 0 check (comments between 0 and 1000),
  notes            text not null default '' check (char_length(notes) <= 500),
  logged_by        uuid not null references public.profiles (user_id),
  updated_at       timestamptz not null default now(),
  constraint outreach_logs_positive check (positive <= replies),
  unique (outreach_id, log_date)
);
create index outreach_logs_org_date_idx on public.outreach_logs (organization_id, log_date desc);

alter table public.outreach_ids enable row level security;
alter table public.outreach_logs enable row level security;
revoke all on public.outreach_ids, public.outreach_logs from public, anon, authenticated;
grant select on public.outreach_ids, public.outreach_logs to authenticated;
create policy outreach_ids_read on public.outreach_ids for select to authenticated
  using (app.is_member(organization_id));
create policy outreach_logs_read on public.outreach_logs for select to authenticated
  using (app.is_member(organization_id));

-- Add (p_id null) or edit an ID. New IDs get the next ATM-NN code.
create or replace function public.save_outreach_id(
  p_organization_id uuid, p_id uuid, p_person text, p_profile_url text, p_login_email text,
  p_password_location text, p_market text, p_niche text, p_saved_search text, p_daily_target int, p_notes text
) returns public.outreach_ids
language plpgsql security definer set search_path = '' as $$
declare r public.outreach_ids; v_url text := btrim(coalesce(p_profile_url, '')); v_next int;
begin
  perform app.require_admin(p_organization_id);
  if v_url <> '' and (v_url !~ '^https://[^\s]+$' or char_length(v_url) > 2000) then
    perform app.fail('OT422', 'profile link must start with https://');
  end if;
  if p_daily_target is null or p_daily_target < 0 or p_daily_target > 1000 then
    perform app.fail('OT422', 'daily target must be between 0 and 1000');
  end if;
  if p_id is null then
    -- Serialize code allocation per organization.
    perform pg_advisory_xact_lock(hashtext('outreach_ids:' || p_organization_id::text));
    select coalesce(max(substr(code, 5)::int), 0) + 1 into v_next from public.outreach_ids where organization_id = p_organization_id;
    insert into public.outreach_ids (organization_id, code, person, profile_url, login_email, password_location,
                                     market, niche, saved_search, daily_target, notes, status_since, created_by)
    values (p_organization_id, 'ATM-' || lpad(v_next::text, 2, '0'), app.require_text(p_person, 'whose profile', 120), v_url,
            app.clean(p_login_email, 320), app.clean(p_password_location, 200), app.require_text(p_market, 'market', 60),
            app.require_text(p_niche, 'niche', 60), app.clean(p_saved_search, 200), p_daily_target, app.clean(p_notes, 2000),
            app.org_today(p_organization_id), auth.uid())
    returning * into r;
    perform app.audit(p_organization_id, 'outreach_id.added', 'outreach_id', r.id, jsonb_build_object('code', r.code));
  else
    update public.outreach_ids set
      person = app.require_text(p_person, 'whose profile', 120), profile_url = v_url,
      login_email = app.clean(p_login_email, 320), password_location = app.clean(p_password_location, 200),
      market = app.require_text(p_market, 'market', 60), niche = app.require_text(p_niche, 'niche', 60),
      saved_search = app.clean(p_saved_search, 200), daily_target = p_daily_target, notes = app.clean(p_notes, 2000),
      updated_at = now()
     where id = p_id and organization_id = p_organization_id
    returning * into r;
    if not found then perform app.fail('OT404', 'ID not found'); end if;
    perform app.audit(p_organization_id, 'outreach_id.updated', 'outreach_id', r.id, jsonb_build_object('code', r.code));
  end if;
  return r;
end $$;

-- Active / restricted (paused) / banned / retired.
create or replace function public.set_outreach_status(p_id uuid, p_status text) returns public.outreach_ids
language plpgsql security definer set search_path = '' as $$
declare r public.outreach_ids;
begin
  perform app.require_uid();
  select * into r from public.outreach_ids where id = p_id for update;
  if not found or not app.is_member(r.organization_id) then perform app.fail('OT404', 'ID not found'); end if;
  perform app.require_admin(r.organization_id);
  if p_status is null or p_status not in ('active', 'restricted', 'banned', 'retired') then
    perform app.fail('OT422', 'unknown status');
  end if;
  if r.status = p_status then return r; end if;
  update public.outreach_ids set status = p_status, status_since = app.org_today(r.organization_id), updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, 'outreach_id.status', 'outreach_id', r.id, jsonb_build_object('code', r.code, 'status', p_status));
  return r;
end $$;

-- One log per ID per day; saving again replaces that day's numbers.
create or replace function public.save_outreach_log(
  p_outreach_id uuid, p_date date, p_sent int, p_accepted int, p_messages int, p_replies int,
  p_positive int, p_followups int, p_comments int, p_notes text
) returns public.outreach_logs
language plpgsql security definer set search_path = '' as $$
declare i public.outreach_ids; l public.outreach_logs; v int;
begin
  perform app.require_uid();
  select * into i from public.outreach_ids where id = p_outreach_id;
  if not found or not app.is_member(i.organization_id) then perform app.fail('OT404', 'ID not found'); end if;
  perform app.require_member(i.organization_id);
  if p_date is null or p_date > app.org_today(i.organization_id) then perform app.fail('OT422', 'you can''t log a future day'); end if;
  foreach v in array array[p_sent, p_accepted, p_messages, p_replies, p_positive, p_followups, p_comments] loop
    if v is null or v < 0 or v > 1000 then perform app.fail('OT422', 'numbers must be between 0 and 1000'); end if;
  end loop;
  if p_positive > p_replies then perform app.fail('OT422', 'positive replies can''t be more than replies received'); end if;
  insert into public.outreach_logs (organization_id, outreach_id, log_date, sent, accepted, messages, replies, positive,
                                    followups, comments, notes, logged_by)
  values (i.organization_id, i.id, p_date, p_sent, p_accepted, p_messages, p_replies, p_positive,
          p_followups, p_comments, app.clean(p_notes, 500), auth.uid())
  on conflict (outreach_id, log_date) do update set
    sent = excluded.sent, accepted = excluded.accepted, messages = excluded.messages, replies = excluded.replies,
    positive = excluded.positive, followups = excluded.followups, comments = excluded.comments, notes = excluded.notes,
    logged_by = excluded.logged_by, updated_at = now()
  returning * into l;
  return l;
end $$;

revoke execute on function
  public.save_outreach_id(uuid, uuid, text, text, text, text, text, text, text, int, text),
  public.set_outreach_status(uuid, text),
  public.save_outreach_log(uuid, date, int, int, int, int, int, int, int, text)
from public, anon;
grant execute on function
  public.save_outreach_id(uuid, uuid, text, text, text, text, text, text, text, int, text),
  public.set_outreach_status(uuid, text),
  public.save_outreach_log(uuid, date, int, int, int, int, int, int, int, text)
to authenticated;
