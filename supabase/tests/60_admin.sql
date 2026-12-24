-- Only the admin can run admin actions; each one works and is logged.

create or replace function tests.t_60_admin() returns setof text language plpgsql as $t$
declare v jsonb; p1 uuid; p2 uuid; p3 uuid; k text; s text; sid uuid := gen_random_uuid();
  v_calls text[] := array[
    'select public.admin_dashboard()', 'select public.admin_health()', 'select public.admin_get_settings()',
    'select public.admin_list_firms()', 'select public.admin_log_entries(10)', 'select public.admin_find_people(''Ramesh'')',
    format('select public.admin_set_firm_status(%L, ''active'', null, current_date + 9)', gen_random_uuid()),
    format('select public.admin_update_person(%L, ''X Y'', ''9815000001'')', gen_random_uuid()),
    format('select public.admin_hide_person(%L, true)', gen_random_uuid()),
    format('select public.admin_hide_lock(%L, %L, true)', gen_random_uuid(), gen_random_uuid()),
    format('select public.admin_erase_person(%L)', gen_random_uuid()),
    'select public.admin_set_setting(''membership_price_inr'', ''1'')',
    'select public.admin_list_users()', 'select public.admin_activity(10)', 'select public.admin_problems()',
    format('select public.admin_remove_user(%L)', gen_random_uuid()), format('select public.admin_end_sessions(%L)', gen_random_uuid())];
begin
  perform tests.fixtures();
  perform tests.be('a');
  p1 := public.lock_person('9815000001', 'Ramesh Patil', '27ABCDE1234F1Z5', '5555', '123456789012', 'Hadapsar', 'note');
  perform tests.be('b');
  perform public.lock_person('9815000001', 'Ramesh Patil');
  p2 := public.lock_person('9815000002', 'Only Beta');

  -- Nobody else can run any admin action
  foreach k in array array['a', 'a_staff', 'free', 'anon'] loop
    perform tests.be(k);
    foreach s in array v_calls loop
      return next throws_ok(s, 'P0001', 'saakh:admin_only', k || ' cannot run: ' || left(s, 45));
    end loop;
  end loop;
  perform tests.nobody();
  return next throws_ok('select public.admin_dashboard()', 'P0001', 'saakh:admin_only', 'someone signed out cannot either');

  perform tests.be('admin');
  -- Lathis
  return next is(jsonb_array_length(public.admin_list_firms()), 3, 'the admin sees every lathi');
  return next is(public.admin_list_firms('waiting') -> 0 ->> 'name', 'Gamma Centering', 'and can filter by status');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'active', null, private.today() + 9)$$, gen_random_uuid()), 'P0001',
    'saakh:not_found', 'an unknown lathi is not found');

  -- People
  v := public.admin_find_people('1234 5678 9012');
  return next is(v -> 0 ->> 'id', p1::text, 'find: by the full bank account number (matched by its scrambled check)');
  return next ok(not (v -> 0 ? 'bank_account') and v -> 0 ->> 'bank_last4' = '9012', 'find: even the admin sees only the last 4 bank digits');
  return next is(public.admin_find_people('27ABCDE1234F1Z5') -> 0 ->> 'id', p1::text, 'find: by GST');
  return next is(public.admin_find_people('+91 98150 00001') -> 0 ->> 'id', p1::text, 'find: by phone');
  return next is(jsonb_array_length(public.admin_find_people('Ramesh') -> 0 -> 'locks'), 2, 'find: shows every lathi''s lock');
  set local plan_cache_mode = force_generic_plan;  -- what Postgres switches to after about 5 calls
  return next lives_ok($$select public.admin_find_people('Ramesh')$$, 'find: a name search keeps working on a reused plan');
  set local plan_cache_mode = auto;

  perform public.admin_update_person(p1, 'Ramesh B Patil', '9815000011', '27ABCDE1234F1Z5', '6666', '123456789012', 'Kothrud', false, 'typo');
  return next is((select name || '|' || phone || '|' || aadhaar_last4 || '|' || site_location from public.people where id = p1),
    'Ramesh B Patil|9815000011|6666|Kothrud', 'correct: the admin can fix any detail, the phone too');
  return next throws_ok(format($$select public.admin_update_person(%L, 'X Y', '9815000002')$$, p1), 'P0001', 'saakh:conflict',
    'correct: a phone another person has is refused');
  return next throws_ok(format($$select public.admin_update_person(%L, 'X Y', '9815000011', p_aadhaar_last4 => '123456789012')$$, p1), 'P0001',
    'saakh:aadhaar_last4_only', 'correct: a full Aadhaar is refused, even for the admin');
  update public.people set photo_path = p1 || '/front.jpg' where id = p1;
  perform public.admin_update_person(p1, 'Ramesh B Patil', '9815000011', p_remove_photo => true, p_reason => 'wrong photo');
  return next is((select photo_path from public.people where id = p1), null, 'correct: the admin can remove a wrong photo');
  return next is((select bank_last4 from public.people where id = p1), '9012', 'correct: an empty bank field keeps the bank account');
  perform public.admin_update_person(p1, 'Ramesh B Patil', '9815000011', p_remove_bank => true, p_reason => 'wrong bank');
  return next is((select coalesce(bank_last4, '-') || coalesce(bank_hash, '-') from public.people where id = p1), '--', 'correct: the admin can remove a wrong bank account');

  perform public.admin_hide_person(p2, true, 'disputed');
  perform tests.be('a');
  return next is(public.search_people('Only Beta'), '[]'::jsonb, 'hide: a hidden person disappears for lathis');
  perform tests.be('admin');
  perform public.admin_hide_person(p2, false, 'resolved');
  perform tests.be('a');
  return next is(jsonb_array_length(public.search_people('Only Beta')), 1, 'hide: and comes back when unhidden');

  perform tests.be('admin');
  perform public.admin_hide_lock(tests.firm('b'), p2, true, 'consent withdrawn from Beta');
  perform tests.be('a');
  return next is(public.search_people('Only Beta'), '[]'::jsonb, 'hold: when the only lock is on hold, the person is not listed');
  perform tests.be('admin');
  perform public.admin_hide_lock(tests.firm('b'), p2, false, 'resolved');

  perform public.admin_erase_person(p2, 'request from the person');
  return next is((select count(*)::int from public.people where id = p2), 0, 'erase: the person is gone');
  return next is((select count(*)::int from public.locks where person_id = p2), 0, 'erase: with their locks');
  return next is((select target from public.admin_log where action = 'person_erased'), p2::text,
    'erase: the log keeps only the erased record''s code, so a restore can repeat the erase');

  -- Removing a lathi
  perform public.admin_set_firm_status(tests.firm('b'), 'removed', 'left the community');
  return next is((select count(*)::int from public.firms where phone = '9000000002'), 0, 'remove: the lathi is gone');
  return next is((select count(*)::int from auth.users where id = tests.u('b')), 0, 'remove: with its logins');
  return next is((select count(*)::int from public.locks l where l.person_id = p1), 1, 'remove: its locks go, others'' stay');
  return next is((select count(*)::int from public.people where id = p1), 1, 'remove: a person another lathi locked is kept');

  -- Settings
  perform public.admin_set_setting('typed_search_limit_per_hour', '500');
  return next is((public.admin_get_settings() ->> 'typed_search_limit_per_hour')::int, 500, 'settings: a limit can be changed');
  return next throws_ok($$select public.admin_set_setting('typed_search_limit_per_hour', '0')$$, 'P0001', 'saakh:invalid_setting', 'settings: 0 is refused');
  return next throws_ok($$select public.admin_set_setting('typed_search_limit_per_hour', '"500"')$$, 'P0001', 'saakh:invalid_setting', 'settings: a number in quotes is refused');
  return next throws_ok($$select public.admin_set_setting('membership_price_inr', '1.5')$$, 'P0001', 'saakh:invalid_setting', 'settings: a fraction is refused');
  return next throws_ok($$select public.admin_set_setting('support_contacts', '{"a": 1}')$$, 'P0001', 'saakh:invalid_setting', 'settings: contacts must be a list');
  return next throws_ok(format($$select public.admin_set_setting('support_contacts', %L)$$, (select jsonb_agg(i) from generate_series(1, 11) i)), 'P0001',
    'saakh:invalid_setting', 'settings: at most 10 contacts');
  return next throws_ok(format($$select public.admin_set_setting('payment_message', %L)$$, to_jsonb(repeat('m', 501))), 'P0001',
    'saakh:invalid_setting', 'settings: a message over 500 letters is refused');
  return next throws_ok($$select public.admin_set_setting('payment_message', null)$$, 'P0001', 'saakh:invalid_setting', 'settings: an empty value is refused');
  return next throws_ok($$select public.admin_set_setting('app_download_url', '"https://x.test"')$$, 'P0001', 'saakh:not_found', 'settings: the dropped Android settings no longer exist');
  return next ok(not (public.admin_get_settings() ? 'app_latest_version'), 'settings: not even in the list');

  -- Public settings: readable before signing in, without the limits
  return next is(tests.try_as('anon', 'select public.get_public_settings()'), 'ok', 'public settings: readable before signing in');
  v := public.get_public_settings();
  return next ok(v ? 'support_contacts' and v ? 'payment_whatsapp', 'public settings: help contacts and the payment number');
  return next ok(not (v ? 'typed_search_limit_per_hour') and not (v ? 'page_open_limit_per_hour'), 'public settings: the search limits stay secret');

  -- Help contact on Get help (set by the admin)
  perform public.admin_set_setting('help_whatsapp', '"9876543210"');
  perform public.admin_set_setting('help_hours', '"9 am to 7 pm, Monday to Saturday"');
  v := public.get_public_settings();
  return next is(v ->> 'help_whatsapp' || '|' || (v ->> 'help_hours'), '9876543210|9 am to 7 pm, Monday to Saturday', 'help: the help number and hours are public');
  perform public.admin_set_setting('help_whatsapp', '""');
  return next is(public.get_public_settings() ->> 'help_whatsapp', '', 'help: the help number can be cleared (Get help then uses the payment number)');
  return next throws_ok($$select public.admin_set_setting('help_whatsapp', '"12345"')$$, 'P0001', 'saakh:invalid_setting', 'help: a short number is refused');
  return next throws_ok($$select public.admin_set_setting('payment_whatsapp', '"5123456789"')$$, 'P0001', 'saakh:invalid_setting', 'payment: only an Indian mobile number');
  return next throws_ok($$select public.admin_set_setting('payment_whatsapp', '""')$$, 'P0001', 'saakh:invalid_setting', 'payment: the number cannot be empty');

  -- Users: the admin sees everyone and can remove a staff member's access
  v := public.admin_list_users();
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'id' = tests.u('a_staff')::text and e ->> 'kind' = 'staff' and e ->> 'firm' is not null),
    'users: lists staff with their lathi');
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'id' = tests.u('a')::text and e ->> 'kind' = 'master'), 'users: and owners');
  return next throws_ok(format($$select public.admin_remove_user(%L)$$, tests.u('a')), 'P0001', 'saakh:not_allowed', 'users: an owner is removed only with their lathi');
  return next throws_ok(format($$select public.admin_remove_user(%L)$$, tests.u('admin')), 'P0001', 'saakh:not_allowed', 'users: the admin cannot be removed');
  return next throws_ok(format($$select public.admin_remove_user(%L)$$, gen_random_uuid()), 'P0001', 'saakh:not_found', 'users: an unknown user is not found');
  perform public.admin_remove_user(tests.u('a_staff'), 'left the job');
  return next is((select count(*)::int from auth.users where id = tests.u('a_staff')), 0, 'users: removing staff deletes their login');
  return next ok(exists (select 1 from public.admin_log where action = 'user_removed' and reason like '%left the job%'), 'users: and it is logged with the reason');

  -- Activity: every lock and unlock, and every admin action, newest first
  v := public.admin_activity(200);
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'action' = 'locked' and e ->> 'person' = 'Ramesh B Patil' and e ->> 'firm' is not null),
    'activity: locks, with the person and the lathi');
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'action' = 'user_removed'), 'activity: and admin actions');
  return next ok((v -> 0 ->> 'at')::timestamptz >= (v -> (jsonb_array_length(v) - 1) ->> 'at')::timestamptz, 'activity: newest first');
  return next is(jsonb_array_length(public.admin_activity(1)), 1, 'activity: the limit is kept');

  -- Problems: wrong staff codes and PINs in the last 2 days
  insert into public.join_attempts (user_id) values (tests.u('free'));
  insert into public.staff_pin_attempts (phone, ok) values ('9811100099', false), ('9811100099', false);
  v := public.admin_problems();
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'what' = 'Wrong join code'), 'problems: wrong join codes');
  return next is((select (e ->> 'times')::int from jsonb_array_elements(v) e where e ->> 'what' = 'Wrong staff PIN'), 2, 'problems: wrong PINs, counted per mobile');
  return next ok(not exists (select 1 from jsonb_array_elements(v) e where e ->> 'what' like '%paused'), 'problems: no pause while under 300 wrong tries');
  insert into public.staff_pin_attempts (phone, ok) select '9811100098', false from generate_series(1, 298);
  insert into public.join_attempts (user_id) select tests.u('free') from generate_series(1, 299);
  v := public.admin_problems();
  return next is((select e ->> 'who' from jsonb_array_elements(v) e where e ->> 'what' = 'Staff sign-in paused'), 'Everyone',
    'problems: 300 wrong staff PINs in 10 minutes shows the pause for everyone');
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'what' = 'Join codes paused'), 'problems: and 300 wrong join codes');

  -- Sessions: a sign-in that was ended stops at once; the admin can end an owner's or staff member's sign-ins
  insert into auth.sessions (id, user_id, created_at, updated_at) values (sid, tests.u('a'), now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', tests.u('a'), 'role', 'authenticated', 'session_id', sid)::text, true);
  return next lives_ok($$select public.my_locks()$$, 'sessions: a sign-in that exists works');
  p3 := public.lock_person('9815000077', 'Photo Check');
  return next ok(private.photo_writer(p3 || '/a.jpg'), 'sessions: it may add a photo');
  perform tests.be('admin');
  return next throws_ok(format('select public.admin_end_sessions(%L)', tests.u('admin')), 'P0001', 'saakh:not_allowed',
    'sessions: not the admin (they sign out their other devices themselves)');
  return next throws_ok(format('select public.admin_end_sessions(%L)', gen_random_uuid()), 'P0001', 'saakh:not_found', 'sessions: an unknown user is not found');
  perform public.admin_end_sessions(tests.u('a'), 'phone stolen');
  return next is((select count(*)::int from auth.sessions where user_id = tests.u('a')), 0, 'sessions: the admin ends every sign-in of an owner');
  return next ok(exists (select 1 from public.admin_log where action = 'sessions_ended' and reason like '%phone stolen%'), 'sessions: and it is logged with the reason');
  perform set_config('request.jwt.claims', json_build_object('sub', tests.u('a'), 'role', 'authenticated', 'session_id', sid)::text, true);
  return next throws_ok($$select public.my_locks()$$, 'P0001', 'saakh:signed_out', 'sessions: the ended sign-in stops working at once');
  return next ok(not private.photo_writer(p3 || '/a.jpg'), 'sessions: and can no longer add photos');
  return next is(public.me(), null, 'sessions: and is nobody to me()');
  perform set_config('request.jwt.claims', json_build_object('sub', tests.u('admin'), 'role', 'authenticated', 'session_id', gen_random_uuid())::text, true);
  return next throws_ok($$select public.admin_dashboard()$$, 'P0001', 'saakh:signed_out', 'sessions: an ended admin sign-in stops too');
  perform tests.be('admin');

  -- Dashboard, health and the log
  v := public.admin_dashboard();
  return next ok(v ? 'waiting' and v ? 'active' and v ? 'people' and v ? 'active_locks', 'dashboard: counts by status, people and locks');
  return next ok(public.admin_health() ? 'top_searchers', 'health: shows the heaviest searchers');
  v := public.admin_log_entries(100);
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'action' = 'firm_removed'), 'log: removing a lathi is logged');
  return next ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'action' = 'person_corrected' and e ->> 'reason' = 'typo'), 'log: with the reason given');
  return next is(v -> 0 ->> 'admin', 'Test Admin', 'log: and who did it');
  return next is(jsonb_array_length(public.admin_log_entries(0)), 1, 'log: a limit of 0 still returns one row, never an error');
end $t$;
