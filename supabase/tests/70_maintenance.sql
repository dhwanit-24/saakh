-- The nightly clean-up job (03:00 India time): old logs, unused sign-ins, subscription states, and the 3-year erase.

create or replace function tests.t_70_maintenance() returns setof text language plpgsql as $t$
declare p_old uuid; p_active uuid; p_recent uuid;
begin
  perform tests.fixtures();

  return next is((select schedule from cron.job where jobname = 'saakh-daily-maintenance'), '30 21 * * *',
    'the job runs every night at 21:30 UTC, which is 03:00 in India');

  -- Logs
  insert into public.search_log (user_id, query, results, at) values
    (tests.u('a'), 'old', 0, now() - interval '32 days'), (tests.u('a'), 'new', 0, now() - interval '1 day');
  insert into public.person_views (user_id, person_id, at) values
    (tests.u('a'), gen_random_uuid(), now() - interval '3 days'), (tests.u('a'), gen_random_uuid(), now());
  insert into public.join_attempts (user_id, at) values (tests.u('a'), now() - interval '2 days'), (tests.u('a'), now());
  insert into public.staff_pin_attempts (phone, ok, at) values ('9200000001', false, now() - interval '31 days'), ('9200000001', false, now());
  perform tests.be('a');
  perform public.create_staff_pin('Pin Staff', '9200000001');
  perform tests.add_user(tests.x(3), null, false, true);
  insert into public.staff_requests (staff_pin_id, device_user, expires_at)
    select id, tests.x(3), now() - interval '1 minute' from public.staff_pins where phone = '9200000001';

  -- Sign-ins that never became a Saakh account
  perform tests.add_x(1); update auth.users set created_at = now() - interval '8 days' where id = tests.x(1);
  perform tests.add_x(2); update auth.users set created_at = now() - interval '6 days' where id = tests.x(2);
  update auth.users set created_at = now() - interval '30 days' where id in (tests.u('a'), tests.u('admin'));

  -- Subscription states
  update public.firms set status = 'active', paid_until = private.today() + 10 where id = tests.firm('a');
  update public.firms set status = 'payment_due', paid_until = private.today() + 40 where id = tests.firm('b');
  update public.firms set status = 'active', paid_until = private.today() - 1 where id = tests.firm('c');

  -- People for the 3-year erase
  perform tests.be('b');
  p_old := public.lock_person('9815000001', 'Old Settled');
  perform public.unlock_person(p_old, 'paid_settled');
  p_active := public.lock_person('9815000002', 'Old But Locked');
  p_recent := public.lock_person('9815000003', 'Recently Settled');
  perform public.unlock_person(p_recent, 'paid_settled');
  update public.people set created_at = now() - interval '4 years' where id in (p_old, p_active, p_recent);
  alter table public.lock_history disable trigger lock_history_no_update;  -- test set-up only: age the history
  update public.lock_history set at = now() - interval '4 years' where person_id in (p_old, p_active);
  alter table public.lock_history enable trigger lock_history_no_update;
  insert into public.shown_people (user_id, person_id, at) values
    (tests.u('a'), p_active, now() - interval '25 hours'), (tests.u('b'), p_active, now());

  perform private.daily_maintenance();
  return next is((select count(*)::int from public.shown_people where person_id = p_active), 1,
    'who-was-shown rows (for photos) older than a day are deleted');

  return next is((select string_agg(query, ',') from public.search_log where user_id = tests.u('a')), 'new', 'search logs older than a month are deleted');
  return next is((select count(*)::int from public.person_views where user_id = tests.u('a')), 1, 'page views older than 2 days are deleted');
  return next is((select count(*)::int from public.join_attempts where user_id = tests.u('a')), 1, 'wrong-code attempts older than a day are deleted');
  return next is((select count(*)::int from public.staff_pin_attempts where phone = '9200000001'), 1, 'PIN tries older than 30 days are deleted');
  return next is((select count(*)::int from public.staff_requests), 0, 'expired staff sign-in requests are deleted');
  return next is((select count(*)::int from public.staff_pins where phone = '9200000001'), 1, 'but the PIN staff member stays');
  return next is((select count(*)::int from auth.users where id = tests.x(1)), 0, 'a Google sign-in with no Saakh account is deleted after 7 days');
  return next is((select count(*)::int from auth.users where id = tests.x(2)), 1, 'but not before');
  return next is((select count(*)::int from auth.users where id in (tests.u('a'), tests.u('admin'))), 2, 'real accounts are never deleted, however old');

  return next is((select status::text from public.firms where id = tests.firm('a')), 'payment_due', 'payment is due 15 days before the end');
  return next is((select status::text from public.firms where id = tests.firm('b')), 'active', 'a lathi that paid again goes back to active');
  return next is((select status::text from public.firms where id = tests.firm('c')), 'unpaid', 'a lathi past its paid date becomes unpaid');

  return next is((select count(*)::int from public.people where id = p_old), 0, 'a person settled over 3 years ago is erased');
  return next is((select count(*)::int from public.people where id = p_active), 1, 'a person still locked is kept, however old');
  return next is((select count(*)::int from public.people where id = p_recent), 1, 'a person with recent activity is kept');
end $t$;
