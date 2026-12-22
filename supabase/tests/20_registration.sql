-- Signing up a lathi with a Google account, and the admin's approval.

create or replace function tests.t_20_registration() returns setof text language plpgsql as $t$
declare v jsonb;
begin
  perform tests.fixtures();

  -- A new Google account has no Saakh account yet and can do nothing
  perform tests.be('free');
  return next is(public.me(), null, 'a new Google account has no Saakh account yet');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:not_member', 'it cannot search');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:not_member', 'or make staff codes');

  -- It registers a lathi
  return next lives_ok($$select public.register_firm('Delta Props', 'Dev Delta', '+91 90000 00004', 'Surat', 1)$$,
    'a Google account can register a lathi');
  v := public.me();
  return next is(v ->> 'kind', 'master', 'the person who registers is the owner');
  return next is(v ->> 'email', 'free@test.saakh', 'their Google email is kept');
  return next is(v ->> 'phone', '9000000004', 'their mobile is kept, tidied');
  return next is(v -> 'firm' ->> 'status', 'waiting', 'the lathi waits for approval');
  return next is(v -> 'firm' ->> 'usable', 'false', 'and cannot be used yet');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:firm_inactive', 'a waiting lathi cannot search');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:firm_inactive', 'or add staff');
  return next throws_ok($$select public.register_firm('Again', 'Dev Delta', '9000000005', 'Surat', 1)$$, 'P0001',
    'saakh:already_registered', 'nobody can register twice');

  -- Accounts that must not get in
  perform tests.be('unconfirmed');
  return next throws_ok($$select public.register_firm('Unconfirmed', 'Un Known', '9000000006', 'Pune', 1)$$, 'P0001',
    'saakh:email_not_confirmed', 'an unconfirmed account cannot register');
  perform tests.be('anon');
  return next throws_ok($$select public.register_firm('Anonymous', 'Anon Ymous', '9000000007', 'Pune', 1)$$, 'P0001',
    'saakh:email_not_confirmed', 'an anonymous sign-in cannot register');
  perform tests.nobody();
  return next throws_ok($$select public.register_firm('Nobody', 'No Body', '9000000008', 'Pune', 1)$$, 'P0001',
    'saakh:email_not_confirmed', 'without a sign-in nobody can register');
  return next is(public.me(), null, 'and me() shows nothing');
  perform tests.be('a_staff');
  return next throws_ok($$select public.register_firm('Staff Firm', 'Sam Staff', '9000000009', 'Pune', 1)$$, 'P0001',
    'saakh:already_registered', 'a staff member cannot also register a lathi');

  -- Bad registrations
  perform tests.add_x(1); perform tests.as_id(tests.x(1));
  return next throws_ok($$select public.register_firm('Old Terms', 'Ola Old', '9000000010', 'Pune', 0)$$, 'P0001',
    'saakh:terms_outdated', 'the current terms must be accepted');
  return next throws_ok($$select public.register_firm('Copy Cat', 'Cop Cat', '9000000001', 'Pune', 1)$$, 'P0001',
    'saakh:register_failed', 'a phone already used by a lathi is refused, without saying so');
  return next throws_ok($$select public.register_firm('Bad Phone', 'Bad Phone', '12345', 'Pune', 1)$$, 'P0001',
    'saakh:invalid_phone', 'a bad phone is refused');
  return next throws_ok($$select public.register_firm('X', 'Bad Name', '9000000011', 'Pune', 1)$$, 'P0001',
    'saakh:invalid_name', 'a one-letter lathi name is refused');
  return next is(public.me(), null, 'a refused registration leaves nothing behind');

  -- The admin approves or rejects
  perform tests.be('admin');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'rejected')$$, tests.firm('c')), 'P0001',
    'saakh:reason_required', 'rejecting needs a reason');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'active')$$, tests.firm('c')), 'P0001',
    'saakh:paid_until_required', 'approving needs a paid-until date');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'active', null, private.today() - 1)$$, tests.firm('c')), 'P0001',
    'saakh:paid_until_required', 'and that date cannot be in the past');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'waiting')$$, tests.firm('c')), 'P0001',
    'saakh:invalid_status', 'a lathi cannot be sent back to waiting');
  perform public.admin_set_firm_status(tests.firm('c'), 'rejected', 'Could not reach the owner');
  perform tests.be('c');
  return next is(public.me() -> 'firm' ->> 'reject_reason', 'Could not reach the owner', 'a rejected lathi sees the reason');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:firm_inactive', 'and cannot search');

  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('c'), 'active', null, private.today() + 30);
  perform tests.be('c');
  return next lives_ok($$select public.search_people('9815000001')$$, 'once approved, the lathi can search');
  return next is(public.me() -> 'firm' ->> 'reject_reason', null, 'and the old reject reason is cleared');
  return next is((public.me() -> 'firm' ->> 'days_left')::int, 30, 'it sees how many days are paid for');

  -- The admin is not a lathi
  perform tests.be('admin');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:not_member', 'the admin cannot search as a lathi');
  return next throws_ok($$select public.lock_person('9815000001', 'Admin Lock')$$, 'P0001', 'saakh:not_member', 'or lock anyone');
end $t$;
