-- Staff without Google: the owner makes a 6-digit PIN for a mobile; the staff phone signs in with mobile + PIN
-- (a device session); the owner approves every new phone. Every try is recorded; wrong PINs lock the mobile.

create or replace function tests.t_32_staff_pin() returns setof text language plpgsql as $t$
declare v jsonb; pin text; pin2 text; w text; w2 text; sid bigint; rid bigint; s text; i int; n int;
  d1 uuid := tests.x(11); d2 uuid := tests.x(12); d3 uuid := tests.x(13);
begin
  perform tests.fixtures();
  perform tests.add_user(d1, null, false, true);
  perform tests.add_user(d2, null, false, true);
  perform tests.add_user(d3, null, false, true);

  -- The owner makes a PIN
  perform tests.be('a');
  v := public.create_staff_pin('Pinu  Staff', '+91 92000 00001');
  pin := v ->> 'pin'; sid := (v ->> 'id')::bigint;
  w := case when pin = '000000' then '111111' else '000000' end;
  return next ok(pin ~ '^[0-9]{6}$', 'a PIN is 6 digits');
  return next ok((select pin_hash like '$2%' and pin_hash <> pin from public.staff_pins where id = sid), 'only a scrambled (bcrypt) PIN is stored');
  return next is((select name || '|' || phone from public.staff_pins where id = sid), 'Pinu Staff|9200000001', 'name and mobile are tidied');
  return next is((select e ->> 'state' from jsonb_array_elements(public.list_staff()) e where e ->> 'name' = 'Pinu Staff'), 'new',
    'the staff list shows them as not signed in yet');
  return next ok(pg_get_functiondef('public.create_staff_pin(text,text)'::regprocedure) !~* 'random\(\)', 'PINs come from a secure random source');
  return next throws_ok($$select public.create_staff_pin('Copy Cat', '9200000001')$$, 'P0001', 'saakh:conflict', 'one PIN per mobile');
  return next throws_ok($$select public.create_staff_pin('Bad Phone', '12345')$$, 'P0001', 'saakh:invalid_phone', 'a bad mobile is refused');
  return next throws_ok($$select public.create_staff_pin('X', '9200000002')$$, 'P0001', 'saakh:invalid_name', 'a one-letter name is refused');
  perform tests.be('a_staff');
  return next throws_ok($$select public.create_staff_pin('Staff Made', '9200000002')$$, 'P0001', 'saakh:master_only', 'staff cannot make PINs');
  perform tests.be('admin');
  return next throws_ok($$select public.create_staff_pin('Admin Made', '9200000002')$$, 'P0001', 'saakh:not_member', 'nor can the admin');

  -- Who may use the PIN sign-in
  perform tests.be('a');
  return next throws_ok(format($$select public.staff_sign_in('9200000001', %L)$$, pin), 'P0001', 'saakh:not_allowed', 'a Google account cannot use the PIN sign-in');
  perform tests.nobody();
  return next throws_ok(format($$select public.staff_sign_in('9200000001', %L)$$, pin), 'P0001', 'saakh:not_allowed', 'nor someone not signed in');

  -- Wrong answers look the same, and are recorded
  perform tests.as_id(d1);
  return next is(public.staff_sign_in('9299999999', '123456'), 'wrong', 'an unknown mobile says wrong');
  return next is(public.staff_sign_in('9200000001', w), 'wrong', 'a wrong PIN says exactly the same');
  return next is((select count(*)::int from public.staff_pin_attempts where device_user = d1 and not ok), 2, 'both tries are recorded');

  -- A right PIN only asks
  return next is(public.staff_sign_in(' 92000 00001 ', pin), 'waiting', 'a right PIN creates a request');
  return next is((select count(*)::int from public.staff_pin_attempts where device_user = d1 and ok), 1, 'the right try is recorded too');
  return next is(public.me(), null, 'but lets nobody in yet');
  return next is(public.my_staff_request() ->> 'lathi', 'Alpha Shuttering', 'the phone sees which lathi it waits for');
  return next is(public.my_staff_request() ->> 'owner_name', 'Asha Alpha', 'and whose approval');
  return next ok((public.my_staff_request() ->> 'number')::int between 10 and 99, 'and a 2-digit number to tell the owner');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:not_member', 'it cannot search while waiting');
  return next throws_ok($$select public.register_firm('Pin Lathi', 'Pin Owner', '9200000099', 'Pune', 1)$$, 'P0001', 'saakh:email_not_confirmed',
    'a PIN phone cannot register a lathi');

  -- Approving: only this lathi's owner
  rid := (select id from public.staff_requests where device_user = d1);
  perform tests.be('b');
  return next throws_ok(format('select public.approve_staff_request(%s)', rid), 'P0001', 'saakh:not_found', 'another lathi cannot approve');
  perform tests.be('a_staff');
  return next throws_ok(format('select public.approve_staff_request(%s)', rid), 'P0001', 'saakh:master_only', 'staff cannot approve');
  perform tests.be('a');
  v := (select e from jsonb_array_elements(public.list_staff()) e where e ->> 'name' = 'Pinu Staff');
  return next is(v ->> 'state', 'waiting', 'the owner sees the request');
  return next is((v ->> 'request_id')::bigint, rid, 'with the request to approve');
  return next is((v ->> 'number')::int, (select match_code::int from public.staff_requests where id = rid), 'and the same number the phone shows');
  return next is(v ->> 'moves', 'false', 'a first phone moves nobody');
  perform tests.be('b');
  return next throws_ok(format('select public.reject_staff_request(%s)', rid), 'P0001', 'saakh:not_found', 'another lathi cannot turn it down');
  perform tests.be('a');
  perform public.approve_staff_request(rid);
  perform tests.as_id(d1);
  return next is(public.me() ->> 'kind', 'staff', 'once approved, the phone is staff');
  return next is(public.me() -> 'firm' ->> 'name', 'Alpha Shuttering', 'of the right lathi');
  return next is(public.me() ->> 'phone', '9200000001', 'with their mobile');
  perform public.search_people('9815000001');
  return next pass('and can search');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:master_only', 'but cannot make codes');
  perform tests.be('a');
  return next is((select e ->> 'state' from jsonb_array_elements(public.list_staff()) e where e ->> 'name' = 'Pinu Staff'), 'active', 'the owner sees them as active');

  -- A new phone needs approval again, and signs the old one out
  perform tests.be('a'); perform public.lock_person('9815000066', 'Shown Person');
  perform tests.as_id(d1); perform public.search_people('9815000066');
  n := (select count(*)::int from public.search_log where user_id = d1);
  perform tests.as_id(d2);
  return next is(public.staff_sign_in('9200000001', pin), 'waiting', 'the same PIN on a new phone asks again');
  perform tests.be('a');
  return next is((select e ->> 'moves' from jsonb_array_elements(public.list_staff()) e where e ->> 'name' = 'Pinu Staff'), 'true',
    'the owner is told approving moves them off their old phone');
  perform public.approve_staff_request((select id from public.staff_requests where device_user = d2));
  return next is((select count(*)::int from auth.users where id = d1), 0, 'approving the new phone signs the old one out');
  perform tests.as_id(d2);
  return next is(public.me() ->> 'name', 'Pinu Staff', 'the new phone is the same staff member');
  return next is((select count(*)::int from public.search_log where user_id = d2), n, 'their recent searches move with them');
  return next ok((select count(*) from public.shown_people where user_id = d2) > 0, 'and so does who they were shown (for photos)');
  return next is((select user_id from public.staff_pins where id = sid), d2, 'the PIN record follows the new phone');

  -- Not them
  perform tests.as_id(d3);
  perform public.staff_sign_in('9200000001', pin);
  perform tests.be('a');
  perform public.reject_staff_request((select id from public.staff_requests where device_user = d3));
  perform tests.as_id(d3);
  return next is(public.my_staff_request(), null, '"Not them" ends the request');
  return next is(public.me(), null, 'and the phone stays out');

  -- Requests run out
  perform public.staff_sign_in('9200000001', pin);
  update public.staff_requests set expires_at = now() - interval '1 second' where device_user = d3;
  perform tests.be('a');
  return next throws_ok(format('select public.approve_staff_request(%s)', (select id from public.staff_requests where device_user = d3)),
    'P0001', 'saakh:request_expired', 'a request older than 30 minutes cannot be approved');
  perform tests.as_id(d3);
  return next is(public.my_staff_request() ->> 'state', 'expired', 'and the phone is told it ran out');
  delete from public.staff_requests where device_user = d3;

  -- Wrong PINs lock the mobile: 5 → 30 minutes, 10 → until a new PIN
  perform tests.be('a');
  pin2 := public.create_staff_pin('Lock Test', '9200000003') ->> 'pin';
  w2 := case when pin2 = '000000' then '111111' else '000000' end;
  perform tests.add_user(tests.x(21), null, false, true); perform tests.as_id(tests.x(21));
  for i in 1..4 loop s := public.staff_sign_in('9200000003', w2); end loop;
  return next is(s, 'wrong', '4 wrong PINs: still just wrong');
  return next is(public.staff_sign_in('9200000003', w2), 'locked', 'the 5th wrong PIN locks the mobile');
  return next ok((select locked_until between now() + interval '29 minutes' and now() + interval '31 minutes' from public.staff_pins where phone = '9200000003'),
    'for 30 minutes');
  return next is(public.staff_sign_in('9200000003', pin2), 'too_many', 'that phone waits too: 5 wrong tries in 10 minutes');
  perform tests.add_user(tests.x(27), null, false, true); perform tests.as_id(tests.x(27));
  for i in 1..5 loop perform public.staff_sign_in('9200000001', pin); end loop;
  return next is(public.staff_sign_in('9200000001', pin), 'too_many',
    'right tries count too: a phone can''t keep asking again to change its number or push another request aside');
  perform tests.add_user(tests.x(22), null, false, true); perform tests.as_id(tests.x(22));
  return next is(public.staff_sign_in('9200000003', pin2), 'locked', 'even the right PIN waits while the mobile is locked');
  update public.staff_pins set locked_until = now() - interval '1 second' where phone = '9200000003';  -- 30 minutes pass
  for i in 1..4 loop s := public.staff_sign_in('9200000003', w2); end loop;
  return next is(s, 'wrong', 'after the wait, wrong PINs 6 to 9 are just wrong');
  perform tests.add_user(tests.x(23), null, false, true); perform tests.as_id(tests.x(23));
  return next is(public.staff_sign_in('9200000003', w2), 'locked', 'the 10th wrong PIN locks it');
  return next is((select locked_until from public.staff_pins where phone = '9200000003'), 'infinity'::timestamptz, 'until the owner makes a new PIN');
  return next is(public.staff_sign_in('9200000003', pin2), 'locked', 'the right old PIN stays locked');
  perform tests.be('a');
  return next is((select e ->> 'state' from jsonb_array_elements(public.list_staff()) e where e ->> 'name' = 'Lock Test'), 'locked', 'the owner sees it locked');
  pin2 := public.new_staff_pin((select id from public.staff_pins where phone = '9200000003')) ->> 'pin';
  perform tests.add_user(tests.x(24), null, false, true); perform tests.as_id(tests.x(24));
  return next is(public.staff_sign_in('9200000003', pin2), 'waiting', 'a new PIN unlocks the mobile');
  return next is((select wrong_count from public.staff_pins where phone = '9200000003'), 0, 'and clears the wrong count');
  perform tests.be('a_staff');
  return next throws_ok(format('select public.new_staff_pin(%s)', sid), 'P0001', 'saakh:master_only', 'staff cannot make a new PIN');
  perform tests.be('b');
  return next throws_ok(format('select public.new_staff_pin(%s)', sid), 'P0001', 'saakh:not_found', 'nor can another lathi');

  -- An unknown mobile answers like a real one, so the answers don't reveal which mobiles are staff logins
  insert into public.staff_pin_attempts (phone, ok) select '9288888888', false from generate_series(1, 4);
  perform tests.add_user(tests.x(26), null, false, true); perform tests.as_id(tests.x(26));
  return next is(public.staff_sign_in('9288888888', '111111'), 'locked', 'an unknown mobile also says locked at the 5th wrong try');
  update public.staff_pin_attempts set at = now() - interval '1 hour' where phone = '9288888888';
  return next is(public.staff_sign_in('9288888888', '111111'), 'wrong', 'and wrong again after 30 minutes, like a real PIN');
  insert into public.staff_pin_attempts (phone, ok) select '9288888888', false from generate_series(1, 3);
  return next is(public.staff_sign_in('9288888888', '111111'), 'locked', 'and locked from the 10th wrong try, like a real PIN');
  delete from public.staff_pin_attempts where phone = '9288888888';
  insert into public.staff_pin_attempts (phone, ok, at) select '9277777777', false, now() - interval '2 hours' from generate_series(1, 5);
  insert into public.staff_pin_attempts (phone, ok, at) select '9277777777', false, now() - interval '110 minutes' from generate_series(1, 5);
  return next is(public.staff_sign_in('9277777777', '111111'), 'wrong', 'tries made while it was locked don''t count towards the 10, like a real PIN');
  delete from public.staff_pin_attempts where phone = '9277777777';

  -- A flood of wrong tries pauses PIN sign-in for everyone
  insert into public.staff_pin_attempts (phone, ok) select '9299999999', false from generate_series(1, 300);
  perform tests.add_user(tests.x(25), null, false, true); perform tests.as_id(tests.x(25));
  return next is(public.staff_sign_in('9200000001', pin), 'busy', 'more than 300 wrong tries in 10 minutes pause it (known trade-off)');
  delete from public.staff_pin_attempts where phone = '9299999999';

  -- Removing
  perform tests.be('b');
  return next throws_ok(format('select public.remove_staff_pin(%s)', sid), 'P0001', 'saakh:not_found', 'another lathi cannot remove a PIN');
  perform tests.be('a');
  perform public.remove_staff_pin((select id from public.staff_pins where phone = '9200000003'));
  return next is((select count(*)::int from public.staff_pins where phone = '9200000003'), 0, 'remove: the PIN record is gone');
  perform public.remove_staff(d2);
  return next is((select count(*)::int from public.staff_pins where id = sid), 0, 'removing an approved PIN staff member removes their PIN too');
  return next is((select count(*)::int from auth.users where id = d2), 0, 'and signs their phone out');

  -- At most 5 staff, both kinds together (Alpha already has Sam, who joined with Google)
  for i in 1..4 loop perform public.create_staff_pin('Cap Staff ' || chr(64 + i), '930000000' || i); end loop;
  return next is(jsonb_array_length(public.list_staff()), 5, 'Google staff and PIN staff count together');
  return next is((select count(*)::int from jsonb_array_elements(public.list_staff()) e where e ->> 'kind' = 'google'), 1, 'the list tells the two kinds apart');
  return next throws_ok($$select public.create_staff_pin('Sixth Staff', '9300000099')$$, 'P0001', 'saakh:staff_full', 'no 6th staff by PIN');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:staff_full', 'nor by join code');
end $t$;
