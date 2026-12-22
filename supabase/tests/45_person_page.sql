-- The person page, editing a person's details, and person photos.

create or replace function tests.t_45_person_page() returns setof text language plpgsql as $t$
declare v jsonb; p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; v_path text; v_del text; v_seen text; i int;
begin
  perform tests.fixtures();
  perform tests.be('a');
  p1 := public.lock_person('9815000001', 'Ramesh Patil', '27ABCDE1234F1Z5', '5555', '123456789012', 'Hadapsar site', 'took 200 props');
  perform tests.be('b');
  perform public.lock_person('9815000001', 'Ramesh Patil', p_note => 'owes 40,000');

  -- What another lathi sees
  v := public.open_person(p1);
  return next ok(v -> 'person' ->> 'bank_account' is null, 'page: another lathi does not get the full bank account');
  return next is(v -> 'person' ->> 'bank_last4', '9012', 'page: only its last 4 digits');
  return next is(v -> 'person' ->> 'added_by', 'Alpha Shuttering', 'page: which lathi added them');
  return next is(v -> 'person' ->> 'site_location', 'Hadapsar site', 'page: the site location');
  return next is(v -> 'person' ->> 'aadhaar_last4', '5555', 'page: the Aadhaar last 4');
  return next is((v ->> 'lock_count')::int, 2, 'page: locked by 2 lathis');
  return next is(v -> 'my_lock' ->> 'note', 'owes 40,000', 'page: my own lock and note');
  return next is(jsonb_array_length(v -> 'other_locks'), 1, 'page: the other lathi''s lock, not mine twice');
  return next is(v -> 'other_locks' -> 0 ->> 'firm', 'Alpha Shuttering', 'other lock: the lathi''s name');
  return next is(v -> 'other_locks' -> 0 ->> 'owner_name', 'Asha Alpha', 'other lock: the owner''s name');
  return next is(v -> 'other_locks' -> 0 ->> 'phone', '9000000001', 'other lock: the number to call');
  return next is(v -> 'other_locks' -> 0 ->> 'note', 'took 200 props', 'other lock: their note');
  return next is(v ->> 'can_edit', 'false', 'only the lathi that added a person may edit them');
  return next is(v ->> 'can_add_photo', 'true', 'but a lathi that locked them may add a missing photo');
  return next ok(not (v ? 'lookups_this_month'), 'the dropped lookup counter is not shown');

  -- History keeps every lock and unlock with its note
  perform tests.be('a');
  v := public.open_person(p1);
  return next ok(not (v -> 'person' ? 'bank_account') and v -> 'person' ->> 'bank_last4' = '9012',
    'page: nobody gets the full bank account now, not even the lathi that added them, only the last 4');
  perform public.unlock_person(p1, 'paid_settled', 'paid back');
  perform tests.be('b');
  v := public.open_person(p1);
  return next is(jsonb_array_length(v -> 'history'), 3, 'history: two locks and one unlock');
  return next is(v -> 'history' -> 0 ->> 'event', 'unlocked', 'history: newest first');
  return next is(v -> 'history' -> 0 ->> 'reason', 'paid_settled', 'history: why it was unlocked');
  return next is(v -> 'history' -> 0 ->> 'note', 'paid back', 'history: and the unlock note');
  return next is(v -> 'history' -> 0 ->> 'firm_id', tests.firm('a')::text, 'history: each row says which lathi, by id');
  return next is((select count(*)::int from jsonb_array_elements(v -> 'history') e where e ->> 'firm_id' = tests.firm('b')::text), 1,
    'history: so one lathi''s own rows can be picked out');
  return next is(jsonb_array_length(v -> 'other_locks'), 0, 'an unlocked lock leaves the active list');
  return next is((v ->> 'lock_count')::int, 1, 'and the count drops');

  -- Staff can view, nothing more
  perform tests.be('a_staff');
  v := public.open_person(p1);
  return next is(v ->> 'can_edit', 'false', 'staff cannot edit');
  return next is(v ->> 'can_add_photo', 'false', 'or add photos');
  return next ok(v -> 'person' ->> 'bank_account' is null and v -> 'person' ->> 'bank_last4' = '9012',
    'staff of the adding lathi get only the last 4 bank digits');

  -- Who cannot open a page
  perform tests.be('b');
  return next throws_ok(format($$select public.open_person(%L)$$, gen_random_uuid()), 'P0001', 'saakh:not_found', 'an unknown person is not found');
  perform tests.be('a');
  p2 := public.lock_person('9815000002', 'Only Alpha');
  perform tests.be('admin');
  perform public.admin_hide_person(p2, true, 'consent withdrawn');
  perform tests.be('b');
  return next throws_ok(format($$select public.open_person(%L)$$, p2), 'P0001', 'saakh:not_found', 'a hidden person cannot be opened by others');
  perform tests.be('a');
  return next is(public.open_person(p2) ->> 'on_hold', 'true', 'the lathi that locked them still can, marked on hold');
  perform tests.be('admin');
  perform public.admin_hide_person(p2, false, 'consent restored');

  -- The page limit
  perform tests.be('b');
  update public.settings set value = '2' where key = 'page_open_limit_per_hour';
  delete from public.person_views where user_id = tests.u('b');
  perform public.open_person(p1); perform public.open_person(p1);
  return next throws_ok(format($$select public.open_person(%L)$$, p1), 'P0001', 'saakh:page_limit', 'the hourly page limit applies');
  update public.settings set value = '1000' where key = 'page_open_limit_per_hour';

  -- Editing: only the adding lathi, only until another lathi locks
  perform tests.be('a');
  return next is(public.open_person(p2) ->> 'can_edit', 'true', 'the adding lathi may edit its own person');
  perform public.update_person(p2, 'Only  Alpha Corrected', '29ABCDE1234F1Z5', '1111', '999988887777', 'Kothrud');
  v := public.open_person(p2) -> 'person';
  return next is(v ->> 'name' || '|' || (v ->> 'gst') || '|' || (v ->> 'aadhaar_last4') || '|' || (v ->> 'bank_last4') || '|' || (v ->> 'site_location'),
    'Only Alpha Corrected|29ABCDE1234F1Z5|1111|7777|Kothrud', 'edit: every detail can be corrected (the bank shows as its last 4)');
  return next is((select bank_hash from public.people where id = p2), private.bank_fingerprint('999988887777'), 'edit: the new bank number is kept only as its check');
  perform public.update_person(p2, 'Only Alpha Corrected');
  v := public.open_person(p2) -> 'person';
  return next ok(v ->> 'gst' is null and v ->> 'site_location' is null, 'edit: optional details can be cleared');
  return next is(v ->> 'bank_last4', '7777', 'edit: an empty bank field keeps the bank account (the website never has the full number)');
  perform public.update_person(p2, 'Only Alpha Corrected', p_remove_bank => true);
  return next is((select coalesce(bank_last4, '-') || coalesce(bank_hash, '-') from public.people where id = p2), '--', 'edit: the bank account can be removed on purpose');
  return next is(v ->> 'phone', '9815000002', 'edit: the phone is never changed by a lathi');
  return next throws_ok(format($$select public.update_person(%L, 'Copy', '27ABCDE1234F1Z5')$$, p2), 'P0001', 'saakh:conflict', 'edit: a GST another person has is refused');
  return next throws_ok(format($$select public.update_person(%L, 'Copy', null, null, '123456789012')$$, p2), 'P0001', 'saakh:conflict', 'edit: so is their bank account');
  return next throws_ok(format($$select public.update_person(%L, 'Copy', null, '123456789012')$$, p2), 'P0001', 'saakh:aadhaar_last4_only', 'edit: a full Aadhaar is refused');
  perform tests.be('a_staff');
  return next throws_ok(format($$select public.update_person(%L, 'Staff Edit')$$, p2), 'P0001', 'saakh:master_only', 'edit: staff cannot');
  perform tests.be('b');
  return next throws_ok(format($$select public.update_person(%L, 'Other Edit')$$, p2), 'P0001', 'saakh:not_allowed', 'edit: another lathi cannot');
  perform public.lock_person('9815000002', 'Only Alpha', p_note => 'me too');
  perform tests.be('a');
  return next throws_ok(format($$select public.update_person(%L, 'Too Late')$$, p2), 'P0001', 'saakh:not_allowed', 'edit: once another lathi locks them, nobody but the admin may');

  -- Photos: who may upload where
  perform tests.be('a');
  perform public.lock_person('9815000003', 'Photo Person');
  v_path := tests.pid('9815000003') || '/front.jpg';
  return next ok(private.photo_writer(v_path), 'photo: the adding owner may upload into that person''s folder');
  return next ok(not private.photo_writer(tests.pid('9815000003') || '/front.png'), 'photo: only .jpg');
  return next ok(not private.photo_writer(tests.pid('9815000003') || '/x/front.jpg'), 'photo: no sub-folders');
  return next ok(not private.photo_writer('../' || v_path), 'photo: no path tricks');
  return next ok(not private.photo_writer('not-a-uuid/front.jpg'), 'photo: the folder must be a person');
  return next ok(not private.photo_writer(p1 || '/front.jpg'), 'photo: not for a person they may not edit and have not locked');
  perform tests.be('a_staff');
  return next ok(not private.photo_writer(v_path), 'photo: staff cannot upload');
  perform tests.be('b');
  return next ok(not private.photo_writer(v_path), 'photo: another lathi cannot upload');
  perform tests.be('admin');
  return next ok(not private.photo_writer(v_path), 'photo: the admin does not upload');

  -- The real storage rules, as the website's role
  perform tests.be('a');
  return next is(tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, v_path)),
    'ok', 'storage: the owner''s upload is accepted');
  perform tests.be('b');
  return next is(tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, tests.pid('9815000003') || '/fake.jpg')),
    '42501', 'storage: another lathi''s upload is refused');
  perform tests.nobody();
  return next is(tests.try_as('anon', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, tests.pid('9815000003') || '/anon.jpg')),
    '42501', 'storage: a visitor''s upload is refused');

  -- Setting the photo on the person (the owner's upload above is the real file)
  perform tests.be('a');
  return next throws_ok(format($$select public.set_person_photo(%L, %L)$$, tests.pid('9815000003'), tests.pid('9815000003') || '/missing.jpg'),
    'P0001', 'saakh:photo_not_uploaded', 'photo: the file must really be uploaded first');
  return next throws_ok(format($$select public.set_person_photo(%L, %L)$$, tests.pid('9815000003'), p1 || '/front.jpg'),
    'P0001', 'saakh:invalid_photo_path', 'photo: a file in another person''s folder is refused');
  perform public.set_person_photo(tests.pid('9815000003'), v_path);
  return next is((select photo_path from public.people where id = tests.pid('9815000003')), v_path, 'photo: saved on the person');
  perform tests.be('b');
  perform public.lock_person('9815000003', 'Photo Person');
  return next is(public.open_person(tests.pid('9815000003')) ->> 'can_add_photo', 'false', 'photo: once there is one, other lathis cannot replace it');
  return next throws_ok(format($$select public.set_person_photo(%L, %L)$$, tests.pid('9815000003'), v_path),
    'P0001', 'saakh:not_allowed', 'photo: and the server refuses if they try');

  -- Removing a photo: the owner who may edit the person clears it, then deletes the old file
  perform tests.be('a');
  p3 := public.lock_person('9815000004', 'Wrong Photo');
  v_path := p3 || '/wrong.jpg';
  perform tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, v_path));
  perform public.set_person_photo(p3, v_path);
  perform set_config('storage.allow_delete_query', 'true', true);  -- what the Storage API sets when it deletes a file
  v_del := format($$delete from storage.objects where bucket_id = 'person-photos' and name = %L$$, v_path);
  perform tests.try_as('authenticated', v_del);
  return next ok(exists (select 1 from storage.objects where bucket_id = 'person-photos' and name = v_path),
    'remove photo: the file still in use cannot be deleted, so no page shows a broken photo');
  perform tests.be('a_staff');
  return next throws_ok(format($$select public.remove_person_photo(%L)$$, p3), 'P0001', 'saakh:master_only', 'remove photo: staff cannot');
  perform tests.be('b');
  return next throws_ok(format($$select public.remove_person_photo(%L)$$, p3), 'P0001', 'saakh:not_allowed', 'remove photo: another lathi cannot');
  perform tests.be('a');
  return next is(public.remove_person_photo(p3), v_path, 'remove photo: the owner may, and is told which file to delete');
  return next ok((select photo_path from public.people where id = p3) is null, 'remove photo: the person has no photo now');
  return next ok(public.remove_person_photo(p3) is null, 'remove photo: removing again does nothing');
  perform tests.be('b');
  perform tests.try_as('authenticated', v_del);
  return next ok(exists (select 1 from storage.objects where bucket_id = 'person-photos' and name = v_path),
    'remove photo: another lathi cannot delete the old file');
  perform tests.nobody();
  perform tests.try_as('anon', v_del);
  return next ok(exists (select 1 from storage.objects where bucket_id = 'person-photos' and name = v_path),
    'remove photo: nor can a visitor');
  perform tests.be('a');
  perform tests.try_as('authenticated', v_del);
  return next ok(not exists (select 1 from storage.objects where bucket_id = 'person-photos' and name = v_path),
    'remove photo: the owner deletes the old file');
  v_path := p3 || '/second.jpg';
  perform tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, v_path));
  perform public.set_person_photo(p3, v_path);
  perform tests.be('b');
  perform public.lock_person('9815000004', 'Wrong Photo');
  perform tests.be('a');
  return next throws_ok(format($$select public.remove_person_photo(%L)$$, p3), 'P0001', 'saakh:not_allowed',
    'remove photo: once another lathi locks them, only the admin may');

  -- Who may see photos: only the photo of a record they can see
  v_path := (select photo_path from public.people where id = p3);
  perform tests.be('a'); return next ok(private.photo_reader(v_path), 'photo view: owners');
  perform tests.be('a_staff'); return next ok(private.photo_reader(v_path), 'photo view: staff');
  perform tests.be('b'); return next ok(private.photo_reader(v_path), 'photo view: another lathi that can see the record');
  perform tests.be('admin'); return next ok(private.photo_reader(v_path), 'photo view: the admin');
  perform tests.be('c'); return next ok(not private.photo_reader(v_path), 'photo view: not a waiting lathi');
  perform tests.be('free'); return next ok(not private.photo_reader(v_path), 'photo view: not an account with no lathi');
  perform tests.nobody(); return next ok(not private.photo_reader(v_path), 'photo view: not someone signed out');
  perform tests.be('a_staff');
  return next ok(not private.photo_reader(p3 || '/wrong.jpg'), 'photo view: not a file no record shows (an old photo)');
  update public.people set hidden = true where id = p3;
  return next ok(not private.photo_reader(v_path), 'photo view: not while the admin holds the record');
  perform tests.be('admin'); return next ok(private.photo_reader(v_path), 'photo view: the admin still can');
  update public.people set hidden = false where id = p3;

  -- A person's folder holds at most 5 files
  perform tests.be('a');
  p4 := public.lock_person('9815000005', 'Many Files');
  for i in 1..5 loop
    perform tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, p4 || '/f' || i || '.jpg'));
  end loop;
  return next is((select count(*)::int from storage.objects where bucket_id = 'person-photos' and name like p4 || '/%'), 5, 'storage: 5 files are fine');
  return next is(tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, p4 || '/f6.jpg')),
    '42501', 'storage: a 6th file in one person''s folder is refused');
  insert into storage.objects (bucket_id, name, owner_id) values ('person-photos', p4 || '/left-by-other.jpg', tests.u('b')::text);
  return next ok(private.photo_writer(p4 || '/left-by-other.jpg') and not private.photo_reader(p4 || '/left-by-other.jpg'),
    'photo view: an owner who may add a photo still cannot open another lathi''s leftover file there');

  -- Photo access: a listed person's photo only after this login was shown them (a search, the check before locking,
  -- or opening the record) in the last day; always for the lathi's own locks and for the admin
  perform tests.be('a');
  p5 := public.lock_person('9815000055', 'Photo Access');
  v_path := p5 || '/face.jpg';
  perform tests.try_as('authenticated', format($$insert into storage.objects (bucket_id, name) values ('person-photos', %L)$$, v_path));
  perform public.set_person_photo(p5, v_path);
  return next ok(private.photo_reader(v_path), 'photo access: the lathi that locked them sees it');
  perform tests.be('a_staff');
  return next ok(private.photo_reader(v_path), 'photo access: so does its staff, without searching');
  perform tests.be('b');
  v_seen := format($$select 1 / count(*) from storage.objects where bucket_id = 'person-photos' and name = %L$$, v_path);
  return next ok(not private.photo_reader(v_path), 'photo access: another lathi does not see it before searching');
  return next is(tests.try_as('authenticated', v_seen), '22012', 'photo access: nor finds it by listing the photo store');
  perform public.search_people('9815000055');
  return next ok(private.photo_reader(v_path), 'photo access: a search that shows the person lets them see it');
  return next is(tests.try_as('authenticated', v_seen), 'ok', 'photo access: through the photo store too');
  update public.shown_people set at = now() - interval '25 hours' where user_id = tests.u('b');
  return next ok(not private.photo_reader(v_path), 'photo access: a day later it is closed again');
  perform public.open_person(p5);
  return next ok(private.photo_reader(v_path), 'photo access: opening the record also lets them see it');
  update public.person_views set at = now() - interval '25 hours' where user_id = tests.u('b');
  return next ok(not private.photo_reader(v_path), 'photo access: also for one day');
  perform public.check_person('9815000055', 'Photo Access');
  return next ok(private.photo_reader(v_path), 'photo access: the check before locking counts as shown');
  perform tests.be('admin');
  return next ok(private.photo_reader(v_path), 'photo access: the admin always sees it');
  return next lives_ok(format($$select private.shown(%L, array[%L, %L, null]::uuid[])$$, tests.u('b'), p5, p5),
    'photo access: a person listed twice is saved once');
  return next ok(exists (select 1 from pg_indexes where tablename = 'people' and indexdef like '%(photo_path)%'),
    'photo access: a person is found by their photo file through an index, not by reading everyone');
end $t$;
