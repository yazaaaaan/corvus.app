-- =============================================================================
-- Live authorization check against the REAL database — leaves NO data behind.
--
-- Everything runs inside one DO block that ALWAYS ends by raising an exception,
-- so Postgres rolls back every insert (users, orgs, tasks, events). Results are
-- returned in the exception message as JSON.
--
--   npx supabase db query --linked -f supabase/tests/live_rls_check.sql
--
-- Tags: AC-03 AC-07 AC-10 AC-12 SEC-RLS SEC-AUDIT SEC-IDEMPOTENCY
-- =============================================================================
do $$
declare
  r jsonb := '[]'::jsonb;
  sfx text := substr(md5(random()::text), 1, 8);
  admin_id uuid := gen_random_uuid(); rev_id uuid := gen_random_uuid();
  mem_id uuid := gen_random_uuid(); mem2_id uuid := gen_random_uuid(); other_id uuid := gen_random_uuid();
  org uuid; other_org uuid; t_mem uuid; t_mem2 uuid; t_rev uuid; t_sub uuid; rpt uuid;
  n int; st text; code text; rid uuid := gen_random_uuid();
  procedure_ok boolean;
begin
  -- helper: record a result
  -- (inline: r := r || jsonb_build_object('check', ..., 'ok', ...))

  -- ---------- setup (as owner) ----------
  insert into auth.users (id, email, email_confirmed_at, aud, role, raw_user_meta_data) values
    (admin_id, 'lc-admin-'||sfx||'@livecheck.invalid', now(), 'authenticated', 'authenticated', '{"full_name":"LC Admin"}'),
    (rev_id,   'lc-rev-'||sfx||'@livecheck.invalid',   now(), 'authenticated', 'authenticated', '{"full_name":"LC Reviewer"}'),
    (mem_id,   'lc-mem-'||sfx||'@livecheck.invalid',   now(), 'authenticated', 'authenticated', '{"full_name":"LC Member"}'),
    (mem2_id,  'lc-mem2-'||sfx||'@livecheck.invalid',  now(), 'authenticated', 'authenticated', '{"full_name":"LC Member2"}'),
    (other_id, 'lc-other-'||sfx||'@livecheck.invalid', now(), 'authenticated', 'authenticated', '{"full_name":"LC Other"}');

  select (public.bootstrap_organization('zz-livecheck-'||sfx, 'Asia/Kolkata', admin_id)).id into org;
  select (public.bootstrap_organization('zz-livecheck-other-'||sfx, 'UTC', other_id)).id into other_org;
  insert into public.memberships (organization_id, user_id, role) values
    (org, rev_id, 'reviewer'), (org, mem_id, 'member'), (org, mem2_id, 'member');
  -- only the team owner manages people; make the check's admin the owner (rolled back)
  update app.team_owner set email = 'lc-admin-'||sfx||'@livecheck.invalid';

  -- act as admin (claims only; RPCs are SECURITY DEFINER)
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  t_mem  := (public.create_task(p_organization_id => org, p_title => 'lc mine',   p_planned_date => current_date, p_assignee_id => mem_id)).id;
  t_mem2 := (public.create_task(p_organization_id => org, p_title => 'lc theirs', p_planned_date => current_date, p_assignee_id => mem2_id)).id;
  t_rev  := (public.create_task(p_organization_id => org, p_title => 'lc rev own', p_planned_date => current_date, p_assignee_id => rev_id)).id;
  t_sub  := (public.create_task(p_organization_id => org, p_title => 'lc snapshot', p_planned_date => current_date, p_assignee_id => mem2_id)).id;

  -- history is append-only even for the owner
  begin
    update public.task_events set event_type = 'approved' where task_id = t_mem;
    r := r || jsonb_build_object('check', 'owner cannot rewrite task_events', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'owner cannot rewrite task_events', 'ok', sqlstate = 'OT403');
  end;

  -- ---------- switch to the API role used by real users ----------
  perform set_config('role', 'authenticated', true);

  -- member visibility
  perform set_config('request.jwt.claim.sub', mem_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', mem_id, 'role', 'authenticated')::text, true);
  select count(*) into n from public.tasks where organization_id = org;
  r := r || jsonb_build_object('check', 'member sees only own tasks', 'ok', n = 1, 'saw', n);
  select count(*) into n from public.task_events where task_id = t_mem2;
  r := r || jsonb_build_object('check', 'member cannot read others'' task history', 'ok', n = 0);
  select count(*) into n from public.daily_reports;
  r := r || jsonb_build_object('check', 'member cannot read reports', 'ok', n = 0);

  -- direct writes blocked
  begin
    update public.tasks set status = 'approved' where id = t_mem;
    r := r || jsonb_build_object('check', 'member direct UPDATE tasks blocked', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'member direct UPDATE tasks blocked', 'ok', sqlstate = '42501');
  end;
  begin
    insert into public.task_events (organization_id, task_id, actor_id, event_type) values (org, t_mem, mem_id, 'approved');
    r := r || jsonb_build_object('check', 'member forged event INSERT blocked', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'member forged event INSERT blocked', 'ok', sqlstate = '42501');
  end;
  begin
    update public.memberships set role = 'admin' where user_id = mem_id;
    r := r || jsonb_build_object('check', 'member self-promotion blocked', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'member self-promotion blocked', 'ok', sqlstate = '42501');
  end;

  -- submit ≠ approve, and member cannot approve
  select status::text into st from public.submit_task(t_mem, 'done', 'https://example.com/x');
  r := r || jsonb_build_object('check', 'submit → submitted (not approved)', 'ok', st = 'submitted');
  begin
    perform public.approve_task(t_mem);
    r := r || jsonb_build_object('check', 'member cannot approve', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'member cannot approve', 'ok', sqlstate = 'OT403');
  end;
  begin
    perform public.start_task(t_mem2);
    r := r || jsonb_build_object('check', 'member cannot act on others'' task', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'member cannot act on others'' task', 'ok', sqlstate = 'OT404');
  end;
  begin
    perform public.claim_notification_deliveries(10);
    r := r || jsonb_build_object('check', 'service-only function blocked for users', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'service-only function blocked for users', 'ok', sqlstate = '42501');
  end;

  -- reviewer: no self-approval; duplicate approval is idempotent
  perform set_config('request.jwt.claim.sub', rev_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', rev_id, 'role', 'authenticated')::text, true);
  perform public.submit_task(t_rev);
  begin
    perform public.approve_task(t_rev);
    r := r || jsonb_build_object('check', 'reviewer cannot self-approve', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'reviewer cannot self-approve', 'ok', sqlstate = 'OT403');
  end;
  perform public.approve_task(t_mem, '', rid);
  perform public.approve_task(t_mem, '', rid);
  select count(*) into n from public.task_events where task_id = t_mem and event_type = 'approved';
  r := r || jsonb_build_object('check', 'retried approval creates one event', 'ok', n = 1);
  -- The reviewer legitimately receives "task_submitted" for t_mem; they must
  -- never see notifications addressed to anyone else (e.g. the member's).
  select count(*) into n from public.notifications where task_id = t_mem and recipient_id <> rev_id;
  r := r || jsonb_build_object('check', 'reviewer cannot read others'' notifications', 'ok', n = 0);
  select count(*) into n from public.notifications where task_id = t_mem and recipient_id = rev_id;
  r := r || jsonb_build_object('check', 'reviewer receives own submission notification', 'ok', n = 1);

  -- cross-organization isolation
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_id, 'role', 'authenticated')::text, true);
  select count(*) into n from public.tasks where organization_id = org;
  r := r || jsonb_build_object('check', 'other org admin sees 0 tasks', 'ok', n = 0);
  select count(*) into n from public.organizations where id = org;
  r := r || jsonb_build_object('check', 'other org admin cannot see org', 'ok', n = 0);
  begin
    perform public.approve_task(t_mem2);
    r := r || jsonb_build_object('check', 'cross-org approve blocked', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'cross-org approve blocked', 'ok', sqlstate = 'OT404');
  end;
  begin
    perform public.create_task(org, 'x', current_date);
    r := r || jsonb_build_object('check', 'cross-org create blocked', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'cross-org create blocked', 'ok', sqlstate = 'OT403');
  end;

  -- report snapshot immutability
  perform set_config('request.jwt.claim.sub', mem2_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', mem2_id, 'role', 'authenticated')::text, true);
  perform public.submit_task(t_sub);
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  -- close the same date the tasks were planned on (current_date); the org's IST
  -- "today" is a day ahead between 18:30 and 24:00 UTC, which would miss them.
  rpt := (public.close_daily_report(org, current_date)).id;
  perform public.approve_task(t_sub);
  select end_of_day_status::text into st from public.daily_report_tasks where report_id = rpt and task_id = t_sub;
  r := r || jsonb_build_object('check', 'closed snapshot unchanged by later approval', 'ok', st = 'submitted');

  -- deactivation
  perform public.set_member_status(org, mem_id, 'deactivated');
  perform set_config('request.jwt.claim.sub', mem_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', mem_id, 'role', 'authenticated')::text, true);
  select count(*) into n from public.tasks;
  r := r || jsonb_build_object('check', 'deactivated member sees nothing', 'ok', n = 0);

  -- anonymous
  perform set_config('role', 'anon', true);
  begin
    perform 1 from public.tasks limit 1;
    r := r || jsonb_build_object('check', 'anonymous cannot read tasks', 'ok', false);
  exception when others then
    r := r || jsonb_build_object('check', 'anonymous cannot read tasks', 'ok', sqlstate = '42501');
  end;

  -- ALWAYS roll back: nothing above is persisted.
  raise exception 'LIVECHECK_RESULTS %', r::text;
end $$;
