-- The website can never touch a table directly; it can only call the intended functions.

create or replace function tests.t_10_access() returns setof text language plpgsql as $t$
declare
  v_api text[] := array[
    'approve_staff_request(bigint)', 'create_staff_pin(text,text)', 'current_staff_code()', 'my_staff_request()',
    'new_staff_pin(bigint)', 'reject_staff_request(bigint)', 'remove_staff_pin(bigint)', 'staff_sign_in(text,text)',
    'update_firm(text,text,text,text)',
    'admin_activity(integer)', 'admin_dashboard()', 'admin_erase_person(uuid,text)', 'admin_find_people(text)', 'admin_get_settings()',
    'admin_health()', 'admin_hide_lock(uuid,uuid,boolean,text)', 'admin_hide_person(uuid,boolean,text)',
    'admin_list_firms(firm_status)', 'admin_list_users()', 'admin_log_entries(integer)', 'admin_problems()', 'admin_remove_user(uuid,text)', 'admin_end_sessions(uuid,text)', 'admin_set_firm_status(uuid,firm_status,text,date,boolean)',
    'admin_set_setting(text,jsonb)', 'admin_update_person(uuid,text,text,text,text,text,text,boolean,text,boolean)',
    'check_person(text,text,text,text,text)', 'create_staff_code()', 'get_public_settings()',
    'join_as_staff(text,text,text)', 'list_staff()', 'lock_person(text,text,text,text,text,text,text,uuid)',
    'me()', 'my_locks()', 'my_unlocks()', 'open_person(uuid)', 'register_firm(text,text,text,text,integer)', 'remove_staff(uuid)',
    'remove_person_photo(uuid)', 'search_people(text)', 'set_person_photo(uuid,text)', 'unlock_person(uuid,unlock_reason,text)',
    'update_person(uuid,text,text,text,text,text,boolean)'];
begin
  -- Tables are closed
  return next is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity), 0,
    'every table has row-level security switched on');
  return next is((select count(*)::int from pg_policies where schemaname = 'public'), 0,
    'no table has a policy, so no row can be read or written directly');
  return next is((select string_agg(c.relname, ', ') from pg_class c
                  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                    and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
                      or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'))), null,
    'visitors and signed-in users hold no rights on any table');
  return next is(tests.try_as('anon', 'select * from public.people'), '42501', 'a visitor cannot read people');
  return next is(tests.try_as('authenticated', 'select * from public.firms'), '42501', 'a signed-in user cannot read lathis directly');
  return next is(tests.try_as('authenticated', 'select * from public.lock_history'), '42501', 'or the lock history');
  return next is(tests.try_as('authenticated', 'update public.settings set value = ''1'''), '42501', 'or change a setting');
  return next is(tests.try_as('authenticated', 'insert into public.app_users (id, name, kind) values (gen_random_uuid(), ''Me'', ''admin'')'),
    '42501', 'or make themselves admin');

  -- Only the intended functions are open
  return next is(
    (select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text collate "C") from pg_proc p
     where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')),
    (select array_agg(x order by x collate "C") from unnest(v_api) x),
    'signed-in users can call exactly the intended functions, nothing more');
  return next is(
    (select array_agg(p.proname::text order by p.proname) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')),
    array['get_public_settings'], 'visitors can call only get_public_settings');
  return next is(
    (select array_agg(p.proname::text order by p.proname) from pg_proc p
     where p.pronamespace = 'private'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')),
    array['is_admin', 'photo_can_add', 'photo_deletable', 'photo_reader', 'photo_writer'], 'in the private schema, only the five photo-rule helpers are callable');
  return next is(
    (select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
       and not coalesce(p.proconfig @> array['search_path=""'], false)),
    null, 'every function pins its search path');

  -- What the owner dropped is really gone
  return next hasnt_table('public', 'lookup_log', 'the lookup counter table is gone');
  return next hasnt_column('public', 'firms', 'photo_path', 'lathis no longer have a photo');
  return next ok(to_regprocedure('public.record_lookup(uuid)') is null and to_regprocedure('public.update_firm_photo(text)') is null
     and to_regprocedure('public.update_person_name(uuid,text)') is null and to_regprocedure('private.photo_folder()') is null,
    'the dropped functions are gone');
  return next is((select count(*)::int from public.settings where key like 'app\_%'), 0, 'the Android version settings are gone');
  return next is((select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'firm photos:%'), 0,
    'no rule opens the old lathi-photo bucket any more');

  -- The new details
  return next hasnt_column('public', 'people', 'bank_account', 'no full bank account number is kept anywhere in people');
  return next has_column('public', 'people', 'bank_last4', 'only its last 4 digits');
  return next has_column('public', 'people', 'bank_hash', 'and a scrambled check used to stop duplicates');
  return next is((select count(*)::int from information_schema.columns
                  where table_schema in ('public', 'private') and column_name ilike '%bank%' and column_name not in ('bank_last4', 'bank_hash')),
    0, 'no other column anywhere holds a bank number');
  return next is(tests.try_as('authenticated', 'select * from vault.decrypted_secrets'), '42501',
    'signed-in users cannot read the key behind the scrambled check');
  return next has_column('public', 'people', 'site_location', 'a site location');
  return next has_column('public', 'people', 'photo_path', 'and a photo');
  return next has_column('public', 'app_users', 'phone', 'users have a mobile number');
  return next has_column('public', 'locks', 'unlock_note', 'an unlock keeps its note');
  return next has_column('public', 'lock_history', 'note', 'and the history keeps every note');

  -- Person photos
  return next is((select b.public::text || '/' || b.file_size_limit || '/' || array_to_string(b.allowed_mime_types, ',')
                  from storage.buckets b where b.id = 'person-photos'), 'false/300000/image/jpeg',
    'person photos: private bucket, JPEG only, 300 KB at most');
  return next is((select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'person photos:%'), 5,
    'person photos: five rules guard the bucket');
  return next is((select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'person photos:%'
                  and roles <> '{authenticated}'), 0, 'person photos: no rule lets visitors in');

  -- The table itself refuses what must never be stored, even if a function had a bug
  return next throws_ok($$insert into public.people (phone, name, aadhaar_last4) values ('9811111111', 'Direct', '123456789012')$$,
    '23514', null::text, 'the table refuses a full Aadhaar number');
  return next throws_ok($$insert into public.people (phone, name, bank_last4, bank_hash) values ('9811111112', 'Direct', '123456789012', repeat('a', 64))$$,
    '23514', null::text, 'and a full bank account number in place of its last 4');
  return next throws_ok($$insert into public.people (phone, name, bank_last4) values ('9811111113', 'Direct', '9012')$$,
    '23514', null::text, 'and last 4 digits without the scrambled check');
  return next throws_ok($$insert into public.people (phone, name) values ('1234', 'Direct')$$,
    '23514', null::text, 'and a malformed phone');

  -- The nightly backup's login (it gets LOGIN and a password by hand on the live project only)
  return next ok(not (select rolcanlogin from pg_roles where rolname = 'saakh_backup'), 'backup login: made unable to sign in (live sets it by hand)');
  return next is((select string_agg(c.relname, ', ') from pg_class c
                  where c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and c.relkind = 'r'
                    and has_table_privilege('saakh_backup', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')), null,
    'backup login: can change no table');
  return next ok((select bool_and(has_table_privilege('saakh_backup', c.oid, 'SELECT')) from pg_class c
                  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'), 'backup login: can read every Saakh table');
  return next is((select array_agg(p.proname::text order by p.proname) from pg_proc p
                  where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
                    and has_function_privilege('saakh_backup', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')),
    array['backup_health', 'backup_logins'], 'backup login: the only extra functions it may call are backup_health and backup_logins');
  return next ok(not has_function_privilege('authenticated', 'private.backup_logins()', 'execute'), 'backup login: nobody signed in can read the sign-in rows');
  return next ok(not has_function_privilege('authenticated', 'private.backup_health()', 'execute'), 'backup login: nobody signed in can read the health numbers');
  return next is((select rolconnlimit from pg_roles where rolname = 'saakh_backup'), 3, 'backup login: at most 3 connections at once');
  return next is((select array_agg(k order by k) from jsonb_object_keys(private.backup_health()) k),
    array['accounts', 'active_locks', 'cleanup_active', 'cleanup_last_run', 'cleanup_ok_7d', 'cleanup_runs_7d',
          'database_bytes', 'lathis', 'people', 'photo_bytes', 'photo_files'],
    'backup health: sizes and counts only, no names');
end $t$;
