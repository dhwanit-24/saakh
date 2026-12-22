-- Test tooling for the TEST database only. Never part of the migrations.
-- Before going live: drop schema tests cascade; drop extension pgtap;
--
-- Each test file defines one function tests.t_NN_name() that returns pgTAP lines.
-- Run them all:   select * from tests.run();
-- Run one:        select * from tests.run('t_50_locking');
-- Every test function runs in its own sub-transaction that is rolled back, so nothing stays.

create extension if not exists pgtap with schema extensions;
create schema if not exists tests;
revoke all on schema tests from public, anon, authenticated;

-- Old test functions from the earlier build are removed so only the current suite runs.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'tests'::regnamespace and p.proname like 't\_%' loop
    execute format('drop function %s', f);
  end loop;
end $$;

-- Fixed ids of the test people.
create or replace function tests.u(k text) returns uuid language sql immutable as $$
  select (case k
    when 'a' then 'aaaaaaaa-0000-0000-0000-000000000001'        -- owner of lathi A (active)
    when 'a_staff' then 'aaaaaaaa-0000-0000-0000-000000000002'  -- staff of lathi A
    when 'b' then 'bbbbbbbb-0000-0000-0000-000000000001'        -- owner of lathi B (active)
    when 'c' then 'cccccccc-0000-0000-0000-000000000001'        -- owner of lathi C (waiting for approval)
    when 'free' then 'eeeeeeee-0000-0000-0000-000000000001'     -- Google account with no lathi yet
    when 'unconfirmed' then 'dddddddd-0000-0000-0000-000000000001'
    when 'anon' then 'dddddddd-0000-0000-0000-000000000002'     -- anonymous sign-in (must get nowhere)
    when 'admin' then '99999999-0000-0000-0000-000000000001'
  end)::uuid
$$;

-- Extra Google accounts for staff and edge cases: tests.x(1), tests.x(2), ...
create or replace function tests.x(n int) returns uuid language sql immutable as $$
  select ('ffffffff-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;

create or replace function tests.add_user(p_id uuid, p_email text, p_confirmed boolean default true,
  p_anonymous boolean default false) returns uuid language sql as $$
  insert into auth.users (id, email, email_confirmed_at, is_anonymous, aud, role, raw_app_meta_data, created_at)
  values (p_id, p_email, case when p_confirmed then now() end, p_anonymous, 'authenticated', 'authenticated',
          case when p_anonymous then '{}'::jsonb else '{"provider": "google", "providers": ["google"]}'::jsonb end, now())
  returning id
$$;

create or replace function tests.add_x(n int) returns uuid language sql as $$
  select tests.add_user(tests.x(n), 'x' || n || '@test.saakh')
$$;

create or replace function tests.firm(k text) returns uuid language sql stable as $$
  select id from public.firms
  where phone = case k when 'a' then '9000000001' when 'b' then '9000000002' when 'c' then '9000000003' end
$$;

create or replace function tests.pid(p_phone text) returns uuid language sql stable as $$
  select id from public.people where phone = p_phone
$$;

-- Act as someone: auth.uid() reads these claims.
create or replace function tests.as_id(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true)
$$;

create or replace function tests.be(k text) returns void language sql as $$
  select tests.as_id(tests.u(k))
$$;

-- No session at all.
create or replace function tests.nobody() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true)
$$;

-- Lathis A and B active (paid for a year), C waiting, staff Sam in A (joined with a real code), one admin.
-- The test project also holds real test data (lathis, sign-ins). Each test first empties the Saakh tables so
-- it starts from a known state; tests.run() rolls every test back, so that data always comes back untouched.
create or replace function tests.fixtures() returns void language plpgsql as $$
declare v_code text;
begin
  if coalesce(current_setting('tests.running', true), '') <> 'on' then
    raise exception 'tests.fixtures() empties the Saakh tables, so it runs only inside tests.run()';
  end if;
  delete from public.firms;          -- with their logins, locks, history and staff codes
  delete from public.people;
  delete from public.app_users;      -- the admin rows left over
  delete from public.search_log;
  delete from public.person_views;
  delete from public.join_attempts;
  delete from public.admin_log;
  delete from public.staff_pin_attempts;  -- PIN staff and their requests went with the lathis

  perform tests.add_user(tests.u('a'), 'a@test.saakh');
  perform tests.add_user(tests.u('a_staff'), 'a.staff@test.saakh');
  perform tests.add_user(tests.u('b'), 'b@test.saakh');
  perform tests.add_user(tests.u('c'), 'c@test.saakh');
  perform tests.add_user(tests.u('free'), 'free@test.saakh');
  perform tests.add_user(tests.u('unconfirmed'), 'unconfirmed@test.saakh', false);
  perform tests.add_user(tests.u('anon'), null, false, true);
  perform tests.add_user(tests.u('admin'), 'admin@test.saakh');
  insert into public.app_users (id, name, email, kind) values (tests.u('admin'), 'Test Admin', 'admin@test.saakh', 'admin');

  perform tests.be('a'); perform public.register_firm('Alpha Shuttering', 'Asha Alpha', '9000000001', 'Pune', 1);
  perform tests.be('b'); perform public.register_firm('Beta Scaffolding', 'Bala Beta', '9000000002', 'Nashik', 1);
  perform tests.be('c'); perform public.register_firm('Gamma Centering', 'Gita Gamma', '9000000003', 'Satara', 1);
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'active', null, private.today() + 365);
  perform public.admin_set_firm_status(tests.firm('b'), 'active', null, private.today() + 365);

  perform tests.be('a'); v_code := public.create_staff_code() ->> 'code';
  perform tests.be('a_staff');
  if public.join_as_staff(v_code, 'Sam Staff', '9100000001') is distinct from 'ok' then
    raise exception 'fixture: staff could not join';
  end if;
end $$;

-- A test login (email and password) on the TEST project only, for the website's dev-only test sign-in
-- and the browser tests. Creates the sign-in, or resets its password if it exists. Never on live.
create or replace function tests.make_login(p_email text, p_password text) returns uuid language plpgsql as $$
declare v_email text := lower(btrim(p_email)); v_id uuid;
begin
  if v_email !~ '@saakh\.test$' then raise exception 'test logins must end in @saakh.test'; end if;
  if char_length(coalesce(p_password, '')) < 16 then raise exception 'test login passwords need 16+ characters'; end if;
  select id into v_id from auth.users where email = v_email;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
      '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (user_id, provider_id, identity_data, provider, created_at, updated_at)
    values (v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
      'email', now(), now());
  else
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = v_id;
  end if;
  return v_id;
end $$;

-- Run SQL as a real API role (anon / authenticated). Returns 'ok' or the error code.
create or replace function tests.try_as(p_role text, p_sql text) returns text language plpgsql as $$
declare r text;
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
    r := 'ok';
  exception when others then
    r := sqlstate;
  end;
  execute 'reset role';
  return r;
end $$;

-- Runs the test functions. Prints only failures and a final count.
create or replace function tests.run(p_only text default null) returns setof text language plpgsql as $$
declare f text; v_out text; v_line text; v_pass int := 0; v_fail int := 0;
begin
  for f in select p.proname::text from pg_proc p
           where p.pronamespace = 'tests'::regnamespace and p.proname like 't\_%'
             and (p_only is null or p.proname = p_only) order by 1 loop
    begin
      perform set_config('search_path', 'public, extensions', true);
      perform set_config('tests.running', 'on', true);
      perform no_plan();
      execute format('select string_agg(t, E''\n'') from tests.%I() t', f) into v_out;
      raise exception using errcode = 'TAP00', message = coalesce(v_out, '');  -- undo everything the test did
    exception
      when sqlstate 'TAP00' then v_out := sqlerrm;
      when others then v_out := 'not ok - ' || f || ' crashed: ' || sqlstate || ' ' || sqlerrm;
    end;
    return next '# ' || f;
    foreach v_line in array string_to_array(v_out, E'\n') loop
      if v_line like 'not ok%' then v_fail := v_fail + 1; return next v_line;
      elsif v_line like 'ok%' then v_pass := v_pass + 1;
      elsif v_line like '#%' then return next v_line;
      end if;
    end loop;
  end loop;
  return next format('RESULT: %s passed, %s failed', v_pass, v_fail);
end $$;
