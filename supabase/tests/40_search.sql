-- Search by phone, GST, name, Aadhaar last 4 or bank account. Only "listed" people are found.

create or replace function tests.t_40_search() returns setof text language plpgsql as $t$
declare v jsonb; p1 uuid; p2 uuid; p5 uuid; n int;
begin
  perform tests.fixtures();
  perform tests.be('a');
  p1 := public.lock_person('9815000001', 'Ramesh Kumar Patil', '27ABCDE1234F1Z5', '5555', '123456789012', 'Hadapsar site', 'took 200 props');
  p2 := public.lock_person('9815000002', 'Ramesh Shinde', p_aadhaar_last4 => '5555');
  perform public.lock_person('9815000003', 'Mistaken Person');
  perform public.unlock_person(tests.pid('9815000003'), 'added_by_mistake');
  perform public.lock_person('9815000004', 'Hidden Person');
  p5 := public.lock_person('9815000005', 'Bank Ten Digits', p_bank_account => '1234567890');
  perform tests.be('admin');
  perform public.admin_hide_person(tests.pid('9815000004'), true, 'consent withdrawn');

  perform tests.be('b');
  -- Phone, however it is typed
  return next is(public.search_people('9815000001') -> 0 ->> 'id', p1::text, 'search: by phone');
  return next is(public.search_people('+91 98150 00001') -> 0 ->> 'id', p1::text, 'search: by phone with +91 and spaces');
  return next is(public.search_people('098150-00001') -> 0 ->> 'id', p1::text, 'search: by phone with a leading 0');
  n := (select count(*)::int from public.search_log where user_id = tests.u('b'));
  return next is(public.search_people('98150'), '[]'::jsonb, 'search: part of a phone finds nothing');
  return next is((select count(*)::int from public.search_log where user_id = tests.u('b')), n, 'and is not even logged');

  -- GST
  return next is(public.search_people(' 27abcde 1234f1z5 ') -> 0 ->> 'id', p1::text, 'search: by GST, any case, spaces ignored');

  -- Name
  v := public.search_people('ramesh');
  return next is(jsonb_array_length(v), 2, 'search: by name, any case, finds both Rameshes');
  return next is(public.search_people('Ra'), '[]'::jsonb, 'search: 2 letters is too short for a name');
  return next is(public.search_people('Ram%'), '[]'::jsonb, 'search: % is a plain character, not a wildcard');
  return next is(public.search_people('Ra_esh'), '[]'::jsonb, 'search: _ is a plain character too');
  return next is(public.search_people(repeat('a', 101)), '[]'::jsonb, 'search: an over-long query returns nothing');
  return next is(public.search_people(''), '[]'::jsonb, 'search: empty returns nothing');
  return next is(public.search_people(null), '[]'::jsonb, 'search: null returns nothing');

  -- Aadhaar last 4
  v := public.search_people('5555');
  return next is(jsonb_array_length(v), 2, 'search: by Aadhaar last 4 lists everyone with those digits');
  return next is(jsonb_array_length(public.search_people('5 5 5 5')), 2, 'search: also with spaces');
  return next is(public.search_people('999988885555'), '[]'::jsonb, 'search: a full Aadhaar number matches nothing (it is never stored)');

  -- Bank account
  return next is(public.search_people('1234 5678 9012') -> 0 ->> 'id', p1::text, 'search: by bank account, spaces ignored');
  return next is(public.search_people('1234567890') -> 0 ->> 'id', p5::text, 'search: a 10-digit bank account is found too');

  -- Who is not found
  return next is(public.search_people('9815000003'), '[]'::jsonb, 'search: a mistaken entry is not found by phone');
  return next is(public.search_people('Mistaken'), '[]'::jsonb, 'search: or by name');
  return next is(public.search_people('9815000004'), '[]'::jsonb, 'search: a person hidden by the admin is not found');
  return next is(public.search_people('Hidden'), '[]'::jsonb, 'search: or by name');

  -- What a result shows
  v := public.search_people('9815000001') -> 0;
  return next is((v ->> 'lock_count')::int, 1, 'result: how many lathis have them locked');
  return next is(v -> 'locked_by' -> 0 ->> 'firm', 'Alpha Shuttering', 'result: which lathis');
  return next ok(v ? 'photo_path', 'result: the photo, if any');
  return next is(v ->> 'locked_by_me', 'false', 'result: whether my lathi locked them');
  return next is(v ->> 'settled', 'false', 'result: not settled');

  -- A settled person stays findable and shows it
  perform tests.be('a');
  perform public.unlock_person(p2, 'paid_settled', 'paid back in full');
  perform tests.be('b');
  v := public.search_people('9815000002') -> 0;
  return next is(v ->> 'settled', 'true', 'a person who paid back is shown as settled');
  return next is((v ->> 'lock_count')::int, 0, 'with no active lock');

  -- Searches are logged, and limited per hour from Settings
  return next is((select query || '/' || results from public.search_log where user_id = tests.u('b') order by id desc limit 1),
    '9815000002/1', 'every search is logged with what was typed and how many were found');
  perform public.search_people('1234 5678 9012');
  return next is((select query from public.search_log where user_id = tests.u('b') order by id desc limit 1),
    'bank ••9012', 'a bank account number is logged only as its last 4');
  update public.settings set value = '2' where key = 'typed_search_limit_per_hour';
  delete from public.search_log;
  perform public.search_people('9815000001');
  perform public.search_people('9815000002');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:search_limit', 'the hourly search limit applies');
  return next throws_ok($$select public.check_person('9815000009', 'Some One')$$, 'P0001', 'saakh:search_limit', 'and the lock check shares it');
  perform tests.be('admin');
  return next is((select e ->> 'who' from jsonb_array_elements(public.admin_problems()) e where e ->> 'what' = 'Hourly search limit reached'),
    'Beta Scaffolding', 'the admin sees the lathi at the limit');
  perform tests.be('a_staff');
  return next lives_ok($$select public.search_people('9815000001')$$, 'the limit is per lathi: another lathi can still search');
  perform public.search_people('9815000002');
  perform tests.be('a');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:search_limit',
    'the owner and staff share one count, so more logins give no more searches');
  return next lives_ok($$select public.check_person('9815000009', 'Some One')$$,
    'but staff searches never use up the owner''s check before locking (it counts the owner''s own checks)');
  update public.settings set value = '300' where key = 'typed_search_limit_per_hour';

  -- Staff can search
  return next is(public.search_people('9815000001') -> 0 ->> 'id', p1::text, 'staff can search');
end $t$;
