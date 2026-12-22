-- Staff join with their own Google account and a one-time code from the owner. Staff can only search and view.

create or replace function tests.t_30_staff() returns setof text language plpgsql as $t$
declare v jsonb; c1 text; c2 text; i int;
begin
  perform tests.fixtures();

  -- The fixture staff joined through the real flow
  perform tests.be('a_staff');
  v := public.me();
  return next is(v ->> 'kind', 'staff', 'a staff member joined with a code');
  return next is(v -> 'firm' ->> 'name', 'Alpha Shuttering', 'into the right lathi');
  return next is(v ->> 'phone', '9100000001', 'with their mobile');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:master_only', 'staff cannot make codes');
  return next throws_ok($$select public.list_staff()$$, 'P0001', 'saakh:master_only', 'or see the staff list');
  return next throws_ok($$select public.current_staff_code()$$, 'P0001', 'saakh:master_only', 'or see the current code');

  -- Codes
  perform tests.be('a');
  v := public.create_staff_code();
  c1 := v ->> 'code';
  return next ok(c1 ~ '^[0-9]{6}$', 'a code is 6 digits');
  return next ok((v ->> 'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes', 'and works for 10 minutes');
  return next ok(pg_get_functiondef('public.create_staff_code()'::regprocedure) !~* 'random\(\)', 'codes come from a secure random source');
  return next is(public.current_staff_code() ->> 'code', c1, 'the current code can be shown again');
  c2 := public.create_staff_code() ->> 'code';
  return next is(public.current_staff_code() ->> 'code', c2, 'showing it again gives the newest code');
  perform tests.add_x(1); perform tests.add_x(2); perform tests.add_x(3);
  perform tests.as_id(tests.x(1));
  if c1 <> c2 then
    return next is(public.join_as_staff(c1, 'Old Code', '9100000011'), 'bad_code', 'a new code replaces the earlier unused one');
  else
    return next pass('a new code replaces the earlier unused one (same digits drawn; skipped)');
  end if;
  return next is(public.join_as_staff(' ' || c2 || ' ', 'Neha Staff', '9100000012'), 'ok', 'the current code works, even with spaces around it');
  perform tests.as_id(tests.x(2));
  return next is(public.join_as_staff(c2, 'Second Try', '9100000013'), 'bad_code', 'a code works only once');
  perform tests.be('a');
  return next is(public.current_staff_code(), null, 'a used code is no longer shown');

  -- An expired code
  perform tests.be('a');
  c1 := public.create_staff_code() ->> 'code';
  update public.staff_codes set expires_at = now() - interval '1 second' where code = c1;
  return next is(public.current_staff_code(), null, 'nor an expired one');
  perform tests.as_id(tests.x(2));
  return next is(public.join_as_staff(c1, 'Late Comer', '9100000014'), 'bad_code', 'an expired code is refused');

  -- Who cannot join
  perform tests.be('a');
  c1 := public.create_staff_code() ->> 'code';
  perform tests.be('anon');
  return next throws_ok(format($$select public.join_as_staff(%L, 'Anon Ymous', '9100000015')$$, c1), 'P0001', 'saakh:not_allowed', 'an anonymous sign-in cannot join');
  perform tests.be('unconfirmed');
  return next throws_ok(format($$select public.join_as_staff(%L, 'Un Known', '9100000016')$$, c1), 'P0001', 'saakh:not_allowed', 'nor an unconfirmed account');
  perform tests.nobody();
  return next throws_ok(format($$select public.join_as_staff(%L, 'No Body', '9100000017')$$, c1), 'P0001', 'saakh:not_allowed', 'nor someone not signed in');
  perform tests.be('b');
  return next throws_ok(format($$select public.join_as_staff(%L, 'Bala Beta', '9100000018')$$, c1), 'P0001', 'saakh:already_registered', 'an owner of another lathi cannot join');
  perform tests.as_id(tests.x(2));
  return next throws_ok(format($$select public.join_as_staff(%L, 'Bad Phone', '12345')$$, c1), 'P0001', 'saakh:invalid_phone', 'a bad mobile is refused');
  return next throws_ok(format($$select public.join_as_staff(%L, 'X', '9100000019')$$, c1), 'P0001', 'saakh:invalid_name', 'a one-letter name is refused');
  return next is((select used_at from public.staff_codes where code = c1), null, 'and a refused join does not use up the code');

  -- Guessing codes
  perform tests.as_id(tests.x(3));
  for i in 1..5 loop perform public.join_as_staff('000000', 'Guess Er', '9100000020'); end loop;
  return next is(public.join_as_staff(c1, 'Guess Er', '9100000020'), 'too_many_attempts', 'after 5 wrong codes in 10 minutes, even the right code waits');
  insert into public.join_attempts (user_id) select gen_random_uuid() from generate_series(1, 300);
  perform tests.as_id(tests.x(2));
  return next is(public.join_as_staff(c1, 'Flood Victim', '9100000021'), 'too_many_attempts', 'a flood of wrong codes pauses joining for everyone (known trade-off)');
  delete from public.join_attempts;

  -- A code for a lathi that has stopped paying
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'unpaid', p_for_payment => true);
  perform tests.as_id(tests.x(2));
  return next is(public.join_as_staff(c1, 'Too Late', '9100000022'), 'firm_inactive', 'nobody can join an unpaid lathi');
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'active');

  -- At most 5 staff
  perform tests.be('a');
  for i in 4..6 loop
    perform tests.add_x(i);
    c1 := public.create_staff_code() ->> 'code';
    perform tests.as_id(tests.x(i));
    perform public.join_as_staff(c1, 'Staff Number' || i, '910000003' || i);
    perform tests.be('a');
  end loop;
  return next is(jsonb_array_length(public.list_staff()), 5, 'a lathi now has 5 staff');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:staff_full', 'no code can be made past 5 staff');

  -- The staff list
  v := public.list_staff();
  return next is((select e ->> 'phone' from jsonb_array_elements(v) e where e ->> 'name' = 'Sam Staff'), '9100000001',
    'the owner sees each staff member by name, with their mobile');
  perform tests.be('b');
  return next is(public.list_staff(), '[]'::jsonb, 'another lathi sees none of them');

  -- Removing staff
  return next throws_ok(format($$select public.remove_staff(%L)$$, tests.u('a_staff')), 'P0001', 'saakh:not_found', 'another lathi cannot remove them');
  perform tests.be('a_staff');
  return next throws_ok(format($$select public.remove_staff(%L)$$, tests.x(1)), 'P0001', 'saakh:master_only', 'staff cannot remove staff');
  perform tests.be('a');
  return next throws_ok(format($$select public.remove_staff(%L)$$, tests.u('a')), 'P0001', 'saakh:not_found', 'the owner cannot remove themselves');
  perform public.remove_staff(tests.u('a_staff'));
  return next is((select count(*)::int from auth.users where id = tests.u('a_staff')), 0, 'a removed staff member''s login is deleted');
  perform tests.be('a_staff');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:not_member', 'and they are shut out at once, even with an old session');
  return next is(public.me(), null, 'they no longer have a Saakh account');
end $t$;
