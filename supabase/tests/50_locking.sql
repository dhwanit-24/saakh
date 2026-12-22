-- Checking a person before locking, locking, unlocking, mistakes and holds, and My locks.

create or replace function tests.t_50_locking() returns setof text language plpgsql as $t$
declare v jsonb; p1 uuid; p2 uuid; q uuid; n int;
begin
  perform tests.fixtures();

  -- A brand-new person
  perform tests.be('a');
  return next is(public.check_person('9815000001', 'Ramesh Patil') ->> 'match', 'none', 'check: a new phone is not on Saakh');
  p1 := public.lock_person('9815000001', 'Ramesh Patil', '27ABCDE1234F1Z5', '5555', '123456789012', 'Hadapsar site', 'took 200 props');
  return next is((select bank_hash from public.people where id = p1), private.bank_fingerprint('123456789012'), 'lock: the bank number is kept only as its scrambled check');
  return next is((select name || '|' || gst || '|' || aadhaar_last4 || '|' || bank_last4 || '|' || site_location from public.people where id = p1),
    'Ramesh Patil|27ABCDE1234F1Z5|5555|9012|Hadapsar site', 'lock: every detail is saved (the bank as its last 4)');
  return next is((select added_by_firm from public.people where id = p1), tests.firm('a'), 'lock: the adding lathi is recorded');
  return next is((select is_locked::text || '|' || note from public.locks where person_id = p1 and firm_id = tests.firm('a')),
    'true|took 200 props', 'lock: the lock and its note');
  return next is((select event::text || '|' || note || '|' || (by_user = tests.u('a'))::text from public.lock_history where person_id = p1),
    'locked|took 200 props|true', 'lock: the history records who, what and the note');
  return next throws_ok($$select public.lock_person('9815000001', 'Ramesh Patil')$$, 'P0001', 'saakh:already_locked', 'lock: a lathi cannot lock the same person twice');

  -- Another lathi finds the same person by any strong detail
  perform tests.be('b');
  v := public.check_person('9815000001', 'Anyone');
  return next is(v ->> 'match', 'phone', 'check: same phone');
  return next is(v -> 'person' ->> 'id', p1::text, 'check: and shows who it is');
  return next is(public.check_person('9815000099', 'Anyone', '27ABCDE1234F1Z5') ->> 'match', 'gst', 'check: same GST, different phone');
  return next is(public.check_person('9815000099', 'Anyone', p_bank_account => '1234-5678-9012') ->> 'match', 'bank', 'check: same bank account, different phone');
  return next is(public.check_person('9815000099', 'Ramesh K Patil', p_aadhaar_last4 => '5555') ->> 'match', 'possible',
    'check: same Aadhaar last 4 and a similar name is a possible match');
  return next is(public.check_person('9815000099', 'Suresh Jadhav', p_aadhaar_last4 => '5555') ->> 'match', 'none',
    'check: same last 4 but a different name is not');

  -- Conflicts: details that point at two different people
  perform tests.be('a');
  p2 := public.lock_person('9815000002', 'Second Person', '29ABCDE1234F1Z5', p_bank_account => '222233334444');
  perform tests.be('b');
  return next is(public.check_person('9815000001', 'Mixed', '29ABCDE1234F1Z5') ->> 'match', 'conflict', 'check: phone of one, GST of another is a conflict');
  return next is(public.check_person('9815000001', 'Mixed', p_bank_account => '222233334444') ->> 'match', 'conflict', 'check: phone of one, bank of another too');
  return next throws_ok($$select public.lock_person('9815000001', 'Mixed', '29ABCDE1234F1Z5')$$, 'P0001', 'saakh:conflict', 'lock: a conflict is refused');
  return next throws_ok($$select public.lock_person('9815000099', 'Mixed', '27ABCDE1234F1Z5', p_bank_account => '222233334444')$$, 'P0001',
    'saakh:conflict', 'lock: GST of one and bank of another is refused');

  -- Locking an existing person never makes a copy
  n := (select count(*)::int from public.people);
  perform public.lock_person('9815000001', 'Different Spelling', p_note => 'owes 40,000');
  return next is((select count(*)::int from public.people), n, 'lock: the same phone joins the existing person, no copy');
  return next is((select name from public.people where id = p1), 'Ramesh Patil', 'lock: and does not change their details');
  perform public.lock_person('9815000077', 'Ramesh K Patil', p_person_id => p2);
  return next is((select count(*)::int from public.locks where person_id = p2 and firm_id = tests.firm('b')), 1,
    'lock: after confirming a possible match, the lock goes on that person');
  return next throws_ok(format($$select public.lock_person('9815000088', 'Ghost', p_person_id => %L)$$, gen_random_uuid()), 'P0001',
    'saakh:not_found', 'lock: an unknown person id is refused');

  -- Bad input never saves anything
  n := (select count(*)::int from public.people);
  return next throws_ok($$select public.lock_person('9815000010', 'Full Aadhaar', p_aadhaar_last4 => '123456789012')$$, 'P0001',
    'saakh:aadhaar_last4_only', 'lock: a full Aadhaar is refused');
  return next throws_ok($$select public.lock_person('9815000010', 'Bad Bank', p_bank_account => '12ab')$$, 'P0001',
    'saakh:invalid_bank_account', 'lock: a bad bank account is refused');
  return next throws_ok($$select public.lock_person('9815000010', 'Long Note', p_note => repeat('n', 301))$$, 'P0001',
    'saakh:note_too_long', 'lock: an over-long note is refused');
  return next throws_ok($$select public.lock_person('12345', 'Bad Phone')$$, 'P0001', 'saakh:invalid_phone', 'lock: a bad phone is refused');
  return next is((select count(*)::int from public.people), n, 'and nothing was saved by any of them');

  -- Staff and waiting lathis
  perform tests.be('a_staff');
  return next throws_ok($$select public.check_person('9815000011', 'Staff Check')$$, 'P0001', 'saakh:master_only', 'staff cannot check');
  return next throws_ok($$select public.lock_person('9815000011', 'Staff Lock')$$, 'P0001', 'saakh:master_only', 'staff cannot lock');
  return next throws_ok(format($$select public.unlock_person(%L)$$, p1), 'P0001', 'saakh:master_only', 'staff cannot unlock');
  perform tests.be('c');
  return next throws_ok($$select public.lock_person('9815000011', 'Waiting Lock')$$, 'P0001', 'saakh:firm_inactive', 'a waiting lathi cannot lock');

  -- Unlocking: only your own lock, with a reason and an optional note
  perform tests.be('a');
  perform public.unlock_person(p1, 'paid_settled', 'paid back in full');
  return next is((select is_locked::text || '|' || unlock_reason || '|' || unlock_note from public.locks where person_id = p1 and firm_id = tests.firm('a')),
    'false|paid_settled|paid back in full', 'unlock: the reason and note are kept');
  return next is((select is_locked from public.locks where person_id = p1 and firm_id = tests.firm('b')), true,
    'unlock: another lathi''s lock on the same person stays');
  return next is((select reason::text || '|' || note from public.lock_history where person_id = p1 and event = 'unlocked'),
    'paid_settled|paid back in full', 'unlock: the history records why');
  return next throws_ok(format($$select public.unlock_person(%L)$$, p1), 'P0001', 'saakh:not_locked', 'unlock: twice is refused');
  return next throws_ok(format($$select public.unlock_person(%L, 'other', %L)$$, p2, repeat('n', 301)), 'P0001', 'saakh:note_too_long', 'unlock: an over-long note is refused');
  perform tests.be('c');
  perform tests.be('admin'); perform public.admin_set_firm_status(tests.firm('c'), 'active', null, private.today() + 30);
  perform tests.be('c');
  return next throws_ok(format($$select public.unlock_person(%L)$$, p1), 'P0001', 'saakh:not_locked', 'unlock: a lathi cannot unlock someone else''s lock');
  perform tests.be('a');
  return next throws_ok(format($$select public.unlock_person(%L)$$, p2), 'P0001', 'saakh:reason_required', 'unlock: a reason is needed');
  perform public.unlock_person(p2, 'other');
  return next is((select hidden from public.locks where person_id = p2 and firm_id = tests.firm('a')), false, 'unlock: a reason other than "added by mistake" hides nothing');

  -- Locking again later
  perform public.lock_person('9815000001', 'Ramesh Patil', p_note => 'did it again');
  return next is((select is_locked::text || '|' || note || '|' || coalesce(unlock_note, '-') || '|' || coalesce(unlock_reason::text, '-')
                  from public.locks where person_id = p1 and firm_id = tests.firm('a')),
    'true|did it again|-|-', 'lock again: a fresh lock, old unlock details cleared');
  return next is((select count(*)::int from public.lock_history where person_id = p1 and firm_id = tests.firm('a')), 3,
    'lock again: the history keeps all three events');

  -- A mistaken entry disappears for everyone and can be reused
  perform public.lock_person('9815000020', 'Wrong Entry', p_site_location => 'Old site');
  q := tests.pid('9815000020');
  perform public.unlock_person(q, 'added_by_mistake');
  perform tests.be('b');
  return next is(public.search_people('9815000020'), '[]'::jsonb, 'mistake: the person is no longer found');
  return next is(public.check_person('9815000020', 'Right Entry') ->> 'match', 'none', 'mistake: and counts as new');
  perform public.lock_person('9815000020', 'Right Entry', p_note => 'real default');
  return next is((select name || '|' || coalesce(site_location, '-') || '|' || (added_by_firm = tests.firm('b'))::text from public.people where id = q),
    'Right Entry|-|true', 'mistake: the next lathi''s details replace the mistaken ones');

  -- The history can never be changed
  return next throws_ok($$update public.lock_history set note = 'rewritten'$$, 'P0001', 'saakh:history_is_permanent', 'history: no row can be changed');

  -- Holds by the admin
  perform tests.be('admin');
  perform public.admin_hide_lock(tests.firm('a'), p1, true, 'consent withdrawn from Alpha');
  perform tests.be('a');
  return next is(public.check_person('9815000001', 'Ramesh Patil') ->> 'match', 'on_hold', 'hold: the lathi sees its lock is on hold');
  perform public.unlock_person(p1, 'paid_settled');
  return next throws_ok($$select public.lock_person('9815000001', 'Ramesh Patil')$$, 'P0001', 'saakh:record_on_hold', 'hold: the lathi cannot lift it by locking again');
  perform tests.be('admin');
  perform public.admin_hide_person(p2, true, 'disputed');
  perform tests.be('b');
  return next throws_ok($$select public.lock_person('9815000002', 'Second Person')$$, 'P0001', 'saakh:record_on_hold', 'hold: a hidden person cannot be locked');

  -- My locks
  perform tests.be('a');
  v := public.my_locks();
  return next is((select string_agg(e ->> 'phone', ',' order by e ->> 'phone') from jsonb_array_elements(v) e), null::text,
    'my locks: unlocked people are not listed');
  perform public.lock_person('9815000030', 'Active One');
  v := public.my_locks();
  return next is(jsonb_array_length(v), 1, 'my locks: only this lathi''s active locks');
  return next is(v -> 0 ->> 'phone', '9815000030', 'my locks: with the phone');
  perform tests.be('a_staff');
  return next is(jsonb_array_length(public.my_locks()), 1, 'my locks: staff see the same list');
  perform tests.be('b');
  return next ok(not exists (select 1 from jsonb_array_elements(public.my_locks()) e where e ->> 'phone' = '9815000030'),
    'my locks: another lathi does not see them');

  -- My unlocks (the Locked tab's "Unlocked" list)
  perform tests.be('a');
  perform public.lock_person('9815000031', 'Paid One');
  perform public.unlock_person(tests.pid('9815000031'), 'paid_settled', 'paid in full');
  v := public.my_unlocks();
  return next is((select string_agg(e ->> 'phone', ',' order by e ->> 'phone') from jsonb_array_elements(v) e),
    '9815000001,9815000002,9815000031', 'my unlocks: this lathi''s unlocked people, not active ones or mistakes');
  return next is((select e ->> 'reason' from jsonb_array_elements(v) e where e ->> 'phone' = '9815000031'), 'paid_settled',
    'my unlocks: with the reason');
  return next ok((select (e ->> 'unlocked_at') is not null from jsonb_array_elements(v) e where e ->> 'phone' = '9815000031'),
    'my unlocks: with the date');
  perform tests.be('a_staff');
  return next is(jsonb_array_length(public.my_unlocks()), 3, 'my unlocks: staff see the same list');
  perform tests.be('b');
  return next ok(not exists (select 1 from jsonb_array_elements(public.my_unlocks()) e where e ->> 'phone' = '9815000031'),
    'my unlocks: another lathi does not see them');

  -- Locking by record id needs a record the lathi can see
  perform tests.be('a'); perform public.lock_person('9815000041', 'Gone Person'); q := tests.pid('9815000041');
  perform public.unlock_person(q, 'added_by_mistake');
  perform tests.be('b');
  return next throws_ok(format($$select public.lock_person('9815000041', 'Gone Person', p_person_id => %L)$$, q), 'P0001', 'saakh:not_found',
    'lock by id: not a record the lathi cannot see');
  perform tests.be('a');
  return next lives_ok(format($$select public.lock_person('9815000041', 'Gone Person', p_person_id => %L)$$, q),
    'lock by id: the lathi''s own earlier record is fine');

  -- New locks: at most the hourly limit per lathi (Settings), counting only locks that were made
  perform tests.be('b');
  delete from public.lock_history;
  update public.settings set value = '1' where key = 'lock_limit_per_hour';
  return next throws_ok($$select public.lock_person('9815000001', 'Ramesh Patil')$$, 'P0001', 'saakh:already_locked',
    'lock limit: a refused lock is not counted');
  perform public.lock_person('9815000091', 'Limit One');
  return next throws_ok($$select public.lock_person('9815000092', 'Limit Two')$$, 'P0001', 'saakh:lock_limit',
    'lock limit: one more than the hourly limit is refused');
  perform tests.be('a');
  return next lives_ok($$select public.lock_person('9815000092', 'Limit Two')$$, 'lock limit: it is per lathi, so others still can');
  perform tests.be('admin');
  return next ok(exists (select 1 from jsonb_array_elements(public.admin_problems()) e
    where e ->> 'what' = 'Hourly lock limit reached' and e ->> 'who' = 'Beta Scaffolding'), 'lock limit: the admin sees the lathi at the limit');
end $t$;
