-- The owner edits their own lathi's details: lathi name, owner name, mobile and city or area.

create or replace function tests.t_35_lathi_edit() returns setof text language plpgsql as $t$
declare v jsonb;
begin
  perform tests.fixtures();

  perform tests.be('a');
  perform public.update_firm('Alpha  Shuttering Co', 'Asha  Alpha', '+91 90000 00011', 'Hadapsar, Pune');
  v := public.me();
  return next is(v -> 'firm' ->> 'name', 'Alpha Shuttering Co', 'edit: the lathi name, tidied');
  return next is(v -> 'firm' ->> 'owner_name', 'Asha Alpha', 'edit: the owner name');
  return next is(v -> 'firm' ->> 'phone', '9000000011', 'edit: the mobile, tidied');
  return next is(v -> 'firm' ->> 'location', 'Hadapsar, Pune', 'edit: the city or area');
  return next is(v ->> 'name', 'Asha Alpha', 'the owner''s own account name follows');
  return next is(v ->> 'phone', '9000000011', 'and their mobile');
  perform public.update_firm('Alpha Shuttering Co', 'Asha Alpha', '9000000011', 'Hadapsar, Pune');
  return next pass('saving the same mobile again is fine');
  return next throws_ok($$select public.update_firm('Alpha', 'Asha Alpha', '9000000002', 'Pune')$$, 'P0001', 'saakh:conflict', 'a mobile another lathi uses is refused');
  return next throws_ok($$select public.update_firm('A', 'Asha Alpha', '9000000011', 'Pune')$$, 'P0001', 'saakh:invalid_name', 'a one-letter lathi name is refused');
  return next throws_ok($$select public.update_firm('Alpha', 'A', '9000000011', 'Pune')$$, 'P0001', 'saakh:invalid_name', 'so is a one-letter owner name');
  return next throws_ok($$select public.update_firm('Alpha', 'Asha Alpha', '12345', 'Pune')$$, 'P0001', 'saakh:invalid_phone', 'a bad mobile is refused');
  return next throws_ok($$select public.update_firm('Alpha', 'Asha Alpha', '9000000011', 'P')$$, 'P0001', 'saakh:invalid_name', 'a one-letter city is refused');

  -- Other lathis see the new details on a lock at once
  perform public.lock_person('9815000001', 'Ramesh Patil', p_note => 'owes');
  perform tests.be('b');
  v := public.open_person(tests.pid('9815000001'));
  return next is(v -> 'other_locks' -> 0 ->> 'firm', 'Alpha Shuttering Co', 'other lathis see the new name on the lock');
  return next is(v -> 'other_locks' -> 0 ->> 'phone', '9000000011', 'and the new number to call');
  return next is((select name from public.firms where id = tests.firm('b')), 'Beta Scaffolding', 'nobody else''s lathi changed');

  -- Who cannot
  perform tests.be('a_staff');
  return next throws_ok($$select public.update_firm('Staff Edit', 'Sam Staff', '9000000077', 'Pune')$$, 'P0001', 'saakh:master_only', 'staff cannot edit the lathi');
  perform tests.be('admin');
  return next throws_ok($$select public.update_firm('Admin Edit', 'Ad Min', '9000000077', 'Pune')$$, 'P0001', 'saakh:not_member', 'the admin is not a lathi member');
  perform tests.be('c');
  return next throws_ok($$select public.update_firm('Gamma Edit', 'Gita Gamma', '9000000077', 'Pune')$$, 'P0001', 'saakh:firm_inactive', 'a lathi waiting for approval cannot edit');
  perform tests.be('a');
  update public.firms set paid_until = private.today() - 1 where phone = '9000000011';  -- lathi A, after its new mobile
  return next throws_ok($$select public.update_firm('Late Edit', 'Asha Alpha', '9000000011', 'Pune')$$, 'P0001', 'saakh:subscription_ended', 'an expired lathi cannot edit');
end $t$;
