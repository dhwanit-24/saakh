-- A lathi works up to its last paid day (India time), then is fully blocked until the admin extends it.

create or replace function tests.t_25_subscription() returns setof text language plpgsql as $t$
declare p uuid;
begin
  perform tests.fixtures();
  perform tests.be('a');
  p := public.lock_person('9815000001', 'Ramesh Patil', p_note => 'took 200 props');

  return next is(private.today(), (now() at time zone 'Asia/Kolkata')::date, 'dates follow India time, not UTC');

  -- The last paid day still works
  update public.firms set paid_until = private.today() where id = tests.firm('a');
  perform tests.be('a');
  return next lives_ok($$select public.search_people('9815000001')$$, 'the owner can work on the last paid day');
  perform tests.be('a_staff');
  return next lives_ok($$select public.search_people('9815000001')$$, 'so can the staff');

  -- The day after, everything stops for owner and staff
  update public.firms set paid_until = private.today() - 1 where id = tests.firm('a');
  perform tests.be('a');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:subscription_ended', 'expired: the owner cannot search');
  return next throws_ok(format($$select public.open_person(%L)$$, p), 'P0001', 'saakh:subscription_ended', 'or open a person');
  return next throws_ok($$select public.check_person('9815000002', 'New Person')$$, 'P0001', 'saakh:subscription_ended', 'or check a person');
  return next throws_ok($$select public.lock_person('9815000002', 'New Person')$$, 'P0001', 'saakh:subscription_ended', 'or lock anyone');
  return next throws_ok(format($$select public.unlock_person(%L, 'paid_settled')$$, p), 'P0001', 'saakh:subscription_ended', 'or unlock (fully blocked, as decided)');
  return next throws_ok($$select public.my_locks()$$, 'P0001', 'saakh:subscription_ended', 'or see its locks');
  return next throws_ok($$select public.my_unlocks()$$, 'P0001', 'saakh:subscription_ended', 'or its unlocks');
  return next throws_ok($$select public.create_staff_code()$$, 'P0001', 'saakh:subscription_ended', 'or add staff');
  return next throws_ok($$select public.list_staff()$$, 'P0001', 'saakh:subscription_ended', 'or list staff');
  return next throws_ok(format($$select public.update_person(%L, 'New Name')$$, p), 'P0001', 'saakh:subscription_ended', 'or edit a person');
  update public.people set photo_path = p || '/front.jpg' where id = p;
  return next ok(not private.photo_reader(p || '/front.jpg'), 'or see photos');
  return next is(public.me() -> 'firm' ->> 'usable', 'false', 'me() still answers, so the website can show "call admin"');
  return next is((public.me() -> 'firm' ->> 'days_left')::int, -1, 'and shows it ended a day ago');
  perform tests.be('a_staff');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:subscription_ended', 'expired: the staff are blocked too');

  -- Other lathis still see its locks
  perform tests.be('b');
  return next is((public.search_people('9815000001') -> 0 ->> 'lock_count')::int, 1, 'other lathis still see the expired lathi''s lock');

  -- The admin extends: it works again at once, without waiting for the nightly job
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'active', null, private.today() + 30);
  perform tests.be('a');
  return next lives_ok($$select public.search_people('9815000001')$$, 'after the admin extends, it works at once');
  return next is((public.me() -> 'firm' ->> 'days_left')::int, 30, 'and shows 30 days left');

  -- "Unpaid" set by hand blocks even with a future date; "payment due" still works
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'unpaid', p_for_payment => true);
  perform tests.be('a');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:subscription_ended', 'a lathi marked unpaid is blocked');
  return next is(public.me() -> 'firm' ->> 'pause_for_payment', 'true', 'paused for the subscription: it is asked to pay');

  -- A pause for another reason needs the reason, which the owner and staff can read
  perform tests.be('admin');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'unpaid')$$, tests.firm('a')), 'P0001', 'saakh:reason_required',
    'a pause needs a reason or "subscription expired"');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'unpaid', '   ')$$, tests.firm('a')), 'P0001', 'saakh:reason_required',
    'spaces are not a reason');
  perform public.admin_set_firm_status(tests.firm('a'), 'unpaid', 'Complaints about false locks; call Saakh');
  perform tests.be('a_staff');
  return next is(public.me() -> 'firm' ->> 'pause_reason', 'Complaints about false locks; call Saakh', 'the staff read the reason');
  return next is(public.me() -> 'firm' ->> 'pause_for_payment', 'false', 'and are not asked to pay');
  perform tests.be('admin');
  return next is(public.admin_list_firms('unpaid') -> 0 ->> 'pause_reason', 'Complaints about false locks; call Saakh', 'the admin list shows it too');
  return next throws_ok(format($$update public.firms set status = 'active', paid_until = private.today() + 5 where id = %L$$, tests.firm('a')),
    '23514', null, 'a lathi that is not paused can''t keep a pause reason');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'active', null, 'infinity')$$, tests.firm('a')), 'P0001', 'saakh:invalid_date',
    'paid until: never "forever"');
  return next throws_ok(format($$select public.admin_set_firm_status(%L, 'active', null, private.today() + 3651)$$, tests.firm('a')), 'P0001', 'saakh:invalid_date',
    'paid until: at most 10 years ahead');
  perform tests.be('admin');
  perform public.admin_set_firm_status(tests.firm('a'), 'payment_due');
  perform tests.be('a');
  return next lives_ok($$select public.search_people('9815000001')$$, 'a lathi with payment due can still work');
  return next ok(public.me() -> 'firm' ->> 'pause_reason' is null, 'restoring clears the pause reason');

  -- The nightly expiry is always a pause for the subscription
  update public.firms set paid_until = private.today() - 1 where id = tests.firm('a');
  perform private.daily_maintenance();
  return next is((select status::text || '/' || pause_for_payment::text from public.firms where id = tests.firm('a')), 'unpaid/true',
    'the nightly expiry pauses it for the subscription');
  update public.firms set status = 'payment_due', paid_until = private.today() + 5 where id = tests.firm('a');

  -- A lathi with no paid-until date at all is not usable
  update public.firms set paid_until = null where id = tests.firm('a');
  return next throws_ok($$select public.search_people('9815000001')$$, 'P0001', 'saakh:subscription_ended', 'no paid-until date means not paid');
end $t$;
