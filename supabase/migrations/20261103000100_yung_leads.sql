-- Leads: a read-only mirror of Yung (the cold-email agent on the founder's
-- laptop) plus a queue of admin decisions on its drafts.
--
--   yung-sync (laptop) ──anon key + sync key──▶ yung_sync_push / pull / ack
--   Atomos OPS UI        ──user JWT──────────────▶ RLS reads + decide_lead_outbox
--
-- * Yung stays the source of truth. OPS only records intent (approve / reject
--   / edit); the item shows as approved or sent once Yung's next push says so.
-- * The sync key is org-scoped, shown once, stored only as a SHA-256 hash, and
--   revocable. The sync functions are the only thing the anon role can call.
-- * Clients get SELECT only (RLS: active members); every write goes through the
--   security definer functions below.
-- Tags: LEADS SEC-AUTHZ SEC-INPUT SEC-RLS

-- ------------------------------------------------------------------ tables ---
create table public.yung_sync_keys (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  key_hash         text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint         text not null check (char_length(key_hint) <= 8),
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  last_used_at     timestamptz,
  revoked_at       timestamptz
);
create unique index yung_sync_keys_one_active on public.yung_sync_keys (organization_id) where revoked_at is null;

create table public.yung_sync_state (
  organization_id  uuid primary key references public.organizations (id) on delete restrict,
  last_push_at     timestamptz,
  yung_running   boolean not null default false,
  sending_paused   boolean not null default false,
  stats            jsonb not null default '{}'::jsonb,
  today            jsonb not null default '{}'::jsonb,
  last_error       text check (char_length(last_error) <= 500),
  push_count       bigint not null default 0
);

create table public.lead_companies (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete restrict,
  yung_id          text not null check (char_length(yung_id) between 1 and 64),
  name               text not null default '',
  domain             text not null default '',
  website            text not null default '',
  industry           text not null default '',
  location           text not null default '',
  company_size       text not null default '',
  description        text not null default '',
  signals            jsonb not null default '[]'::jsonb check (jsonb_typeof(signals) = 'array'),
  yung_updated_at  timestamptz,
  synced_at          timestamptz not null default now(),
  unique (organization_id, yung_id)
);

create table public.lead_prospects (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete restrict,
  yung_id             text not null check (char_length(yung_id) between 1 and 64),
  company_yung_id     text not null default '',
  first_name            text not null default '',
  last_name             text not null default '',
  title                 text not null default '',
  email                 text not null default '',
  email_status          text not null default '',
  linkedin_url          text not null default '',
  status                text not null default '',
  score                 numeric,
  personalization_notes text not null default '',
  timezone              text not null default '',
  yung_updated_at     timestamptz,
  synced_at             timestamptz not null default now(),
  unique (organization_id, yung_id)
);
create index lead_prospects_company_idx on public.lead_prospects (organization_id, company_yung_id);

create table public.lead_outbox (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references public.organizations (id) on delete restrict,
  yung_id               text not null check (char_length(yung_id) between 1 and 64),
  prospect_yung_id      text not null default '',
  conversation_yung_id  text not null default '',
  step                    int,
  kind                    text not null default '',
  to_email                text not null default '',
  subject                 text not null default '',
  body                    text not null default '',
  status                  text not null default '',
  send_at                 timestamptz,
  sent_at                 timestamptz,
  error                   text not null default '',
  yung_created_at       timestamptz,
  yung_updated_at       timestamptz,
  synced_at               timestamptz not null default now(),
  unique (organization_id, yung_id)
);
create index lead_outbox_status_idx on public.lead_outbox (organization_id, status);
create index lead_outbox_sent_idx on public.lead_outbox (organization_id, sent_at desc);

create table public.lead_conversations (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete restrict,
  yung_id           text not null check (char_length(yung_id) between 1 and 64),
  prospect_yung_id  text not null default '',
  channel             text not null default '',
  intent              text not null default '',
  stage               text not null default '',
  status              text not null default '',
  thread              jsonb not null default '[]'::jsonb check (jsonb_typeof(thread) = 'array'),
  prospect_messages   int not null default 0,
  last_prospect_at    timestamptz,
  yung_updated_at   timestamptz,
  synced_at           timestamptz not null default now(),
  unique (organization_id, yung_id)
);

create table public.lead_decisions (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete restrict,
  outbox_yung_id  text not null check (char_length(outbox_yung_id) between 1 and 64),
  action            text not null check (action in ('approve', 'reject', 'edit')),
  new_subject       text check (char_length(new_subject) <= 300),
  new_body          text check (char_length(new_body) <= 20000),
  decided_by        uuid not null references public.profiles (user_id),
  decided_at        timestamptz not null default now(),
  state             text not null default 'queued' check (state in ('queued', 'applied', 'failed')),
  result_message    text check (char_length(result_message) <= 500),
  applied_at        timestamptz
);
create index lead_decisions_queue_idx on public.lead_decisions (organization_id, decided_at) where state = 'queued';
create index lead_decisions_item_idx on public.lead_decisions (organization_id, outbox_yung_id, decided_at desc);

-- ----------------------------------------------------------------- access ---
alter table public.yung_sync_keys enable row level security;
alter table public.yung_sync_state enable row level security;
alter table public.lead_companies enable row level security;
alter table public.lead_prospects enable row level security;
alter table public.lead_outbox enable row level security;
alter table public.lead_conversations enable row level security;
alter table public.lead_decisions enable row level security;

revoke all on public.yung_sync_keys, public.yung_sync_state, public.lead_companies, public.lead_prospects,
  public.lead_outbox, public.lead_conversations, public.lead_decisions from public, anon, authenticated;
grant select on public.yung_sync_keys, public.yung_sync_state, public.lead_companies, public.lead_prospects,
  public.lead_outbox, public.lead_conversations, public.lead_decisions to authenticated;

-- Key metadata (never the key itself): admins only.
create policy yung_sync_keys_read on public.yung_sync_keys for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r where r.role = 'admin'));
create policy yung_sync_state_read on public.yung_sync_state for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));
create policy lead_companies_read on public.lead_companies for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));
create policy lead_prospects_read on public.lead_prospects for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));
create policy lead_outbox_read on public.lead_outbox for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));
create policy lead_conversations_read on public.lead_conversations for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));
create policy lead_decisions_read on public.lead_decisions for select to authenticated using (
  organization_id in (select r.organization_id from app.my_org_roles() r));

-- Two new admin alerts.
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder',
  'task_reminder', 'review_waiting', 'lead_drafts_waiting', 'lead_reply_hot'));

-- ---------------------------------------------------------------- helpers ---
-- Organization for a sync key; fails the same way for unknown and revoked keys.
create or replace function app.yung_key_org(p_key text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_id uuid;
begin
  if p_key is null or char_length(p_key) not between 20 and 200 then
    perform app.fail('OT401', 'invalid sync key');
  end if;
  select k.organization_id, k.id into v_org, v_id from public.yung_sync_keys k
   where k.key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and k.revoked_at is null;
  if v_org is null then perform app.fail('OT401', 'invalid sync key'); end if;
  update public.yung_sync_keys set last_used_at = now() where id = v_id;
  return v_org;
end $$;

-- ISO-8601 text → timestamptz, or null for anything else (never raises).
create or replace function app.yung_ts(p text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  if p is null or p !~ '^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$' then
    return null;
  end if;
  return p::timestamptz;
exception when others then
  return null;
end $$;

-- Only plain http(s) links are kept (they are rendered as links in the UI).
create or replace function app.yung_url(p text) returns text
language sql immutable set search_path = '' as $$
  select case when btrim(coalesce(p, '')) ~* '^https?://[^\s<>"]+$' and char_length(btrim(p)) <= 2000
              then btrim(p) else '' end
$$;

-- A JSON array from the payload, or a validation error; capped in length.
create or replace function app.yung_array(p jsonb, p_field text, p_max int) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if p is null then return '[]'::jsonb; end if;
  if jsonb_typeof(p) <> 'array' then perform app.fail('OT422', p_field || ' must be a list'); end if;
  if jsonb_array_length(p) > p_max then perform app.fail('OT422', 'too many ' || p_field); end if;
  return p;
end $$;

-- -------------------------------------------------------------- sync (anon) --
-- Full snapshot from Yung. `ids` lists every row Yung has (rows missing
-- from it are deleted); `companies`/`prospects`/`outbox`/`conversations`
-- carry the rows that are new or changed since the last push.
create or replace function public.yung_sync_push(p_key text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_state public.yung_sync_state;
  v_first boolean;
  v_ids jsonb;
  v_companies jsonb; v_prospects jsonb; v_outbox jsonb; v_convos jsonb;
  v_new_drafts text[];
  v_hot jsonb;
  v_ev jsonb;
  v_hot_n int := 0;
  v_admin record;
begin
  v_org := app.yung_key_org(p_key);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then perform app.fail('OT422', 'payload must be an object'); end if;
  if octet_length(p_payload::text) > 6 * 1024 * 1024 then perform app.fail('OT422', 'payload too large'); end if;

  v_ids := p_payload -> 'ids';
  if v_ids is null or jsonb_typeof(v_ids) <> 'object' then perform app.fail('OT422', 'ids is required'); end if;
  perform app.yung_array(v_ids -> 'companies', 'company ids', 20000);
  perform app.yung_array(v_ids -> 'prospects', 'prospect ids', 40000);
  perform app.yung_array(v_ids -> 'outbox', 'outbox ids', 100000);
  perform app.yung_array(v_ids -> 'conversations', 'conversation ids', 20000);
  if exists (select 1 from unnest(array['companies', 'prospects', 'outbox', 'conversations']) k where v_ids -> k is null) then
    perform app.fail('OT422', 'ids must list companies, prospects, outbox and conversations');
  end if;
  v_companies := app.yung_array(p_payload -> 'companies', 'companies', 5000);
  v_prospects := app.yung_array(p_payload -> 'prospects', 'prospects', 5000);
  v_outbox := app.yung_array(p_payload -> 'outbox', 'outbox rows', 5000);
  v_convos := app.yung_array(p_payload -> 'conversations', 'conversations', 2000);

  perform pg_advisory_xact_lock(hashtext('yung_sync:' || v_org::text));
  select * into v_state from public.yung_sync_state where organization_id = v_org for update;
  v_first := v_state.last_push_at is null;
  if v_state.last_push_at > now() - interval '15 seconds' then
    perform app.fail('OT409', 'too soon: push at most every 15 seconds');
  end if;


  -- What's new, compared with the mirror before this push (for alerts).
  select coalesce(array_agg(x ->> 'id' order by x ->> 'id'), '{}') into v_new_drafts
    from jsonb_array_elements(v_outbox) x
    left join public.lead_outbox o on o.organization_id = v_org and o.yung_id = x ->> 'id'
   where x ->> 'status' = 'pending_review' and (o.id is null or o.status <> 'pending_review');

  select coalesce(jsonb_agg(jsonb_build_object('id', h.yung_id, 'intent', h.intent, 'n', h.n) order by h.yung_id), '[]'::jsonb)
    into v_hot
    from (
      select x ->> 'id' as yung_id, app.clean(x ->> 'intent', 40) as intent,
             (select count(*)::int from jsonb_array_elements(case when jsonb_typeof(x -> 'thread') = 'array' then x -> 'thread' else '[]' end) m
               where m ->> 'sender' = 'prospect') as n,
             c.id as mirror_id, c.intent as old_intent, c.stage as old_stage, c.prospect_messages as old_n, x ->> 'stage' as stage
        from jsonb_array_elements(v_convos) x
        left join public.lead_conversations c on c.organization_id = v_org and c.yung_id = x ->> 'id'
       where x ->> 'intent' in ('interested', 'escalate') or x ->> 'stage' = 'closing'
    ) h
   where h.mirror_id is null or h.old_intent is distinct from h.intent or h.old_stage is distinct from h.stage or h.old_n < h.n;

  -- Upserts (one row per id; later duplicates in the same payload are ignored).
  insert into public.lead_companies as t (organization_id, yung_id, name, domain, website, industry, location,
                                          company_size, description, signals, yung_updated_at, synced_at)
  select distinct on (x ->> 'id') v_org, x ->> 'id', app.clean(x ->> 'name', 200), app.clean(x ->> 'domain', 255),
         app.yung_url(x ->> 'website'), app.clean(x ->> 'industry', 120), app.clean(x ->> 'location', 200),
         app.clean(x ->> 'company_size', 60), app.clean(x ->> 'description', 2000),
         (select coalesce(jsonb_agg(jsonb_build_object(
                    'code', app.clean(s ->> 'code', 60), 'label', app.clean(s ->> 'label', 120),
                    'value', app.clean(s ->> 'value', 300), 'evidence_url', app.yung_url(s ->> 'evidence_url'))), '[]'::jsonb)
            from (select s from jsonb_array_elements(case when jsonb_typeof(x -> 'signals') = 'array' then x -> 'signals' else '[]' end) s
                   where jsonb_typeof(s) = 'object' limit 40) q),
         app.yung_ts(x ->> 'updated_at'), now()
    from jsonb_array_elements(v_companies) x
   where char_length(coalesce(x ->> 'id', '')) between 1 and 64
  on conflict (organization_id, yung_id) do update set
    name = excluded.name, domain = excluded.domain, website = excluded.website, industry = excluded.industry,
    location = excluded.location, company_size = excluded.company_size, description = excluded.description,
    signals = excluded.signals, yung_updated_at = excluded.yung_updated_at, synced_at = now();

  insert into public.lead_prospects as t (organization_id, yung_id, company_yung_id, first_name, last_name, title, email,
                                          email_status, linkedin_url, status, score, personalization_notes, timezone,
                                          yung_updated_at, synced_at)
  select distinct on (x ->> 'id') v_org, x ->> 'id', app.clean(x ->> 'company_id', 64), app.clean(x ->> 'first_name', 120),
         app.clean(x ->> 'last_name', 120), app.clean(x ->> 'title', 200), app.clean(x ->> 'email', 320),
         app.clean(x ->> 'email_status', 20), app.yung_url(x ->> 'linkedin_url'), app.clean(x ->> 'status', 30),
         case when jsonb_typeof(x -> 'score') = 'number' then least(greatest((x ->> 'score')::numeric, -1e6), 1e6) end,
         app.clean(x ->> 'personalization_notes', 4000), app.clean(x ->> 'timezone', 64),
         app.yung_ts(x ->> 'updated_at'), now()
    from jsonb_array_elements(v_prospects) x
   where char_length(coalesce(x ->> 'id', '')) between 1 and 64
  on conflict (organization_id, yung_id) do update set
    company_yung_id = excluded.company_yung_id, first_name = excluded.first_name, last_name = excluded.last_name,
    title = excluded.title, email = excluded.email, email_status = excluded.email_status, linkedin_url = excluded.linkedin_url,
    status = excluded.status, score = excluded.score, personalization_notes = excluded.personalization_notes,
    timezone = excluded.timezone, yung_updated_at = excluded.yung_updated_at, synced_at = now();

  insert into public.lead_outbox as t (organization_id, yung_id, prospect_yung_id, conversation_yung_id, step, kind,
                                       to_email, subject, body, status, send_at, sent_at, error,
                                       yung_created_at, yung_updated_at, synced_at)
  select distinct on (x ->> 'id') v_org, x ->> 'id', app.clean(x ->> 'prospect_id', 64), app.clean(x ->> 'conversation_id', 64),
         case when jsonb_typeof(x -> 'step') = 'number' then least(greatest((x ->> 'step')::numeric, 0), 99)::int end,
         app.clean(x ->> 'kind', 30), app.clean(x ->> 'to_email', 320), app.clean(x ->> 'subject', 300),
         left(coalesce(x ->> 'body', ''), 20000), app.clean(x ->> 'status', 30),
         app.yung_ts(x ->> 'send_at'), app.yung_ts(x ->> 'sent_at'), app.clean(x ->> 'error', 500),
         app.yung_ts(x ->> 'created_at'), app.yung_ts(x ->> 'updated_at'), now()
    from jsonb_array_elements(v_outbox) x
   where char_length(coalesce(x ->> 'id', '')) between 1 and 64
  on conflict (organization_id, yung_id) do update set
    prospect_yung_id = excluded.prospect_yung_id, conversation_yung_id = excluded.conversation_yung_id,
    step = excluded.step, kind = excluded.kind, to_email = excluded.to_email, subject = excluded.subject,
    body = excluded.body, status = excluded.status, send_at = excluded.send_at, sent_at = excluded.sent_at,
    error = excluded.error, yung_created_at = excluded.yung_created_at,
    yung_updated_at = excluded.yung_updated_at, synced_at = now();

  insert into public.lead_conversations as t (organization_id, yung_id, prospect_yung_id, channel, intent, stage, status,
                                              thread, prospect_messages, last_prospect_at, yung_updated_at, synced_at)
  select distinct on (x ->> 'id') v_org, x ->> 'id', app.clean(x ->> 'prospect_id', 64), app.clean(x ->> 'channel', 30),
         app.clean(x ->> 'intent', 40), app.clean(x ->> 'stage', 40), app.clean(x ->> 'status', 30),
         th.thread, th.n, th.last_at, app.yung_ts(x ->> 'updated_at'), now()
    from jsonb_array_elements(v_convos) x
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object(
               'sender', case when m ->> 'sender' = 'prospect' then 'prospect' else 'yung' end,
               'content', left(coalesce(m ->> 'content', ''), 20000),
               'timestamp', app.clean(m ->> 'timestamp', 40)) order by q.ord), '[]'::jsonb) as thread,
             count(*) filter (where m ->> 'sender' = 'prospect')::int as n,
             max(app.yung_ts(m ->> 'timestamp')) filter (where m ->> 'sender' = 'prospect') as last_at
        from (select m, ord from jsonb_array_elements(case when jsonb_typeof(x -> 'thread') = 'array' then x -> 'thread' else '[]' end)
                with ordinality as e(m, ord) where jsonb_typeof(m) = 'object' order by ord desc limit 100) q
    ) th
   where char_length(coalesce(x ->> 'id', '')) between 1 and 64
  on conflict (organization_id, yung_id) do update set
    prospect_yung_id = excluded.prospect_yung_id, channel = excluded.channel, intent = excluded.intent,
    stage = excluded.stage, status = excluded.status, thread = excluded.thread,
    prospect_messages = excluded.prospect_messages, last_prospect_at = excluded.last_prospect_at,
    yung_updated_at = excluded.yung_updated_at, synced_at = now();

  -- Full snapshot: anything Yung no longer has goes.
  delete from public.lead_companies where organization_id = v_org
     and yung_id not in (select jsonb_array_elements_text(v_ids -> 'companies'));
  delete from public.lead_prospects where organization_id = v_org
     and yung_id not in (select jsonb_array_elements_text(v_ids -> 'prospects'));
  delete from public.lead_outbox where organization_id = v_org
     and yung_id not in (select jsonb_array_elements_text(v_ids -> 'outbox'));
  delete from public.lead_conversations where organization_id = v_org
     and yung_id not in (select jsonb_array_elements_text(v_ids -> 'conversations'));

  insert into public.yung_sync_state as s (organization_id, last_push_at, yung_running, sending_paused, stats, today, last_error, push_count)
  values (v_org, now(),
          coalesce(p_payload #>> '{yung,running}', '') = 'true',
          coalesce(p_payload #>> '{yung,sending_paused}', '') = 'true',
          case when jsonb_typeof(p_payload -> 'stats') = 'object' and octet_length((p_payload -> 'stats')::text) <= 16384 then p_payload -> 'stats' else '{}'::jsonb end,
          case when jsonb_typeof(p_payload -> 'today') = 'object' and octet_length((p_payload -> 'today')::text) <= 16384 then p_payload -> 'today' else '{}'::jsonb end,
          nullif(app.clean(p_payload #>> '{yung,error}', 500), ''), 1)
  on conflict (organization_id) do update set
    last_push_at = excluded.last_push_at, yung_running = excluded.yung_running, sending_paused = excluded.sending_paused,
    stats = excluded.stats, today = excluded.today, last_error = excluded.last_error, push_count = s.push_count + 1;

  -- Alerts for admins: one per batch of new drafts, one per hot reply. The
  -- dedupe key makes a retried push silent. Hot replies already there on the
  -- very first push are not announced (that's history, not news).
  for v_admin in
    select m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
     where m.organization_id = v_org and m.role = 'admin' and m.status = 'active' and p.is_active
  loop
    if cardinality(v_new_drafts) > 0 then
      perform app.notify(v_org, v_admin.user_id, null, 'lead_drafts_waiting',
        jsonb_build_object('title', case when cardinality(v_new_drafts) = 1 then '1 new email to approve'
                                         else cardinality(v_new_drafts) || ' new emails to approve' end,
                           'count', cardinality(v_new_drafts)),
        'lead_drafts:' || v_admin.user_id || ':' || md5(array_to_string(v_new_drafts, ',')));
    end if;
    if not v_first then
      v_hot_n := 0;
      for v_ev in select e from jsonb_array_elements(v_hot) e loop
        v_hot_n := v_hot_n + 1;
        exit when v_hot_n > 10;
        perform app.notify(v_org, v_admin.user_id, null, 'lead_reply_hot',
          jsonb_build_object('title', case v_ev ->> 'intent' when 'escalate' then 'A reply needs you (escalated)'
                                                           when 'interested' then 'A prospect replied: interested'
                                                           else 'A conversation reached closing' end,
                             'intent', v_ev ->> 'intent'),
          'lead_hot:' || v_admin.user_id || ':' || md5(v_org::text || (v_ev ->> 'id')) || ':' || (v_ev ->> 'intent') || ':' || (v_ev ->> 'n'));
      end loop;
    end if;
  end loop;

  return jsonb_build_object(
    'companies', (select count(*) from public.lead_companies where organization_id = v_org),
    'prospects', (select count(*) from public.lead_prospects where organization_id = v_org),
    'outbox', (select count(*) from public.lead_outbox where organization_id = v_org),
    'conversations', (select count(*) from public.lead_conversations where organization_id = v_org));
end $$;

-- Decisions waiting for Yung, oldest first (edits before a later approve).
create or replace function public.yung_sync_pull(p_key text)
returns table (id uuid, outbox_yung_id text, action text, new_subject text, new_body text, decided_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.yung_key_org(p_key);
begin
  return query
  select d.id, d.outbox_yung_id, d.action, d.new_subject, d.new_body, d.decided_at
    from public.lead_decisions d
   where d.organization_id = v_org and d.state = 'queued'
   order by d.decided_at, d.id
   limit 100;
end $$;

-- Yung applied (or refused) a decision. Acking twice is a no-op.
create or replace function public.yung_sync_ack(p_key text, p_decision_id uuid, p_ok boolean, p_message text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.yung_key_org(p_key);
begin
  if p_decision_id is null or p_ok is null then perform app.fail('OT422', 'decision id and result are required'); end if;
  update public.lead_decisions
     set state = case when p_ok then 'applied' else 'failed' end,
         result_message = nullif(app.clean(p_message, 500), ''), applied_at = now()
   where id = p_decision_id and organization_id = v_org and state = 'queued';
end $$;

-- ------------------------------------------------------------ admin RPCs ---
-- Approve / reject / edit a draft Yung is holding for review. Only records
-- intent; Yung applies it on its next sync.
--   approve → replaces a queued approve/reject, keeps a queued edit (applied first)
--   reject / edit → replaces anything still queued for that draft
create or replace function public.decide_lead_outbox(
  p_organization_id uuid, p_outbox_yung_id text, p_action text, p_subject text, p_body text
) returns public.lead_decisions
language plpgsql security definer set search_path = '' as $$
declare o public.lead_outbox; d public.lead_decisions; v_subject text; v_body text;
begin
  perform app.require_admin(p_organization_id);
  if p_action is null or p_action not in ('approve', 'reject', 'edit') then perform app.fail('OT422', 'unknown action'); end if;
  select * into o from public.lead_outbox
   where organization_id = p_organization_id and yung_id = p_outbox_yung_id for update;
  if not found then perform app.fail('OT404', 'email not found'); end if;
  if o.status <> 'pending_review' then perform app.fail('OT409', 'this email is no longer waiting for review'); end if;

  if p_action = 'edit' then
    v_body := app.require_text(p_body, 'body', 20000);
    -- Replies keep their subject so they stay in the prospect's thread.
    v_subject := case when o.kind = 'reply' then o.subject else app.require_text(p_subject, 'subject', 300) end;
  end if;

  delete from public.lead_decisions
   where organization_id = p_organization_id and outbox_yung_id = o.yung_id and state = 'queued'
     and (p_action <> 'approve' or action in ('approve', 'reject'));

  insert into public.lead_decisions (organization_id, outbox_yung_id, action, new_subject, new_body, decided_by)
  values (p_organization_id, o.yung_id, p_action, v_subject, v_body, auth.uid())
  returning * into d;
  perform app.audit(p_organization_id, 'lead.' || p_action, 'lead_outbox', o.id, jsonb_build_object('decision_id', d.id));
  return d;
end $$;

-- New sync key (replaces any active one). The plaintext is returned once.
create or replace function public.create_yung_sync_key(p_organization_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_key text; v_id uuid;
begin
  perform app.require_admin(p_organization_id);
  update public.yung_sync_keys set revoked_at = now() where organization_id = p_organization_id and revoked_at is null;
  v_key := 'hsk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.yung_sync_keys (organization_id, key_hash, key_hint, created_by)
  values (p_organization_id, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), right(v_key, 4), auth.uid())
  returning id into v_id;
  perform app.audit(p_organization_id, 'yung_sync_key.created', 'yung_sync_key', v_id);
  return v_key;
end $$;

create or replace function public.revoke_yung_sync_key(p_organization_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform app.require_admin(p_organization_id);
  update public.yung_sync_keys set revoked_at = now()
   where organization_id = p_organization_id and revoked_at is null returning id into v_id;
  if v_id is null then perform app.fail('OT404', 'no active sync key'); end if;
  perform app.audit(p_organization_id, 'yung_sync_key.revoked', 'yung_sync_key', v_id);
end $$;

revoke execute on function
  app.yung_key_org(text), app.yung_ts(text), app.yung_url(text), app.yung_array(jsonb, text, int),
  public.yung_sync_push(text, jsonb), public.yung_sync_pull(text), public.yung_sync_ack(text, uuid, boolean, text),
  public.decide_lead_outbox(uuid, text, text, text, text),
  public.create_yung_sync_key(uuid), public.revoke_yung_sync_key(uuid)
from public, anon, authenticated;
-- The sync script has no user session: anon key + the sync key.
grant execute on function public.yung_sync_push(text, jsonb), public.yung_sync_pull(text),
  public.yung_sync_ack(text, uuid, boolean, text) to anon;
grant execute on function public.decide_lead_outbox(uuid, text, text, text, text),
  public.create_yung_sync_key(uuid), public.revoke_yung_sync_key(uuid) to authenticated;
