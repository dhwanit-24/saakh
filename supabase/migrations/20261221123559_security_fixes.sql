-- Fixes from the security check of 2026-12-21 (no SQL injection and no way to become admin were found;
-- these are the smaller holes it did find).

-------------------------------------------------------------------------------
-- 1. Admin Records search: worked out the bank fingerprint for any text after about 5 searches
--    (Postgres's cached plan ran it before the "is it 9-18 digits" test) and then failed every time.
-------------------------------------------------------------------------------
create or replace function public.admin_find_people(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare q text := btrim(coalesce(p_query, '')); d text := private.norm_phone(p_query);
  b text := regexp_replace(coalesce(p_query, ''), '[\s-]', '', 'g');
  h text := case when b ~ '^[0-9]{9,18}$' then private.bank_fingerprint(b) end;
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone,
      'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4, 'bank_last4', p.bank_last4,
      'site_location', p.site_location, 'photo_path', p.photo_path, 'hidden', p.hidden,
      'lock_count', private.active_lock_count(p.id),
      'locks', coalesce((select jsonb_agg(jsonb_build_object('firm_id', f.id, 'firm', f.name,
          'is_locked', l.is_locked, 'hidden', l.hidden, 'admin_hidden', l.admin_hidden,
          'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
          from public.locks l join public.firms f on f.id = l.firm_id where l.person_id = p.id), '[]'::jsonb)) order by p.name)
    from (select * from public.people p
          where p.phone = d or p.gst = upper(replace(q, ' ', ''))
             or p.bank_hash = h
             or (char_length(q) >= 3 and p.name ilike '%' || private.like_escape(q) || '%')
          limit 50) p), '[]'::jsonb);
end $function$;

-------------------------------------------------------------------------------
-- 2. A bank account number typed into Check was kept in full in search_log for a month.
--    Now only its last 4 are kept, and the rows already there are masked the same way.
-------------------------------------------------------------------------------
create or replace function public.search_people(p_query text) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(); q text := btrim(coalesce(p_query, ''));
  d text := regexp_replace(q, '[\s+()-]', '', 'g'); v_ids uuid[]; v_res jsonb;
begin
  if (select count(*) from public.search_log where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('typed_search_limit_per_hour') then
    raise exception 'saakh:search_limit';
  end if;
  if char_length(q) > 100 then return '[]'::jsonb; end if;

  if d ~ '^[0-9]{4}$' then
    select array_agg(x.id) into v_ids from (
      select p.id from public.people p
      where p.aadhaar_last4 = d and not p.hidden and private.is_listed(p.id)
      order by p.name limit 20) x;
  elsif d ~ '^[0-9]+$' then
    if private.norm_phone(d) !~ '^[6-9][0-9]{9}$' and d !~ '^[0-9]{9,18}$' then return '[]'::jsonb; end if;
    select array_agg(p.id) into v_ids from public.people p
      where p.phone = private.norm_phone(d)
         or (d ~ '^[0-9]{9,18}$' and p.bank_hash = private.bank_fingerprint(d));
  elsif upper(d) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    select array_agg(p.id) into v_ids from public.people p where p.gst = upper(d);
  elsif char_length(regexp_replace(q, '[^[:alpha:]]', '', 'g')) >= 3 then
    select array_agg(x.id) into v_ids from (
      select p.id from public.people p
      where not p.hidden and private.is_listed(p.id) and p.name ilike '%' || private.like_escape(q) || '%'
      order by extensions.similarity(p.name, q) desc, p.name limit 20) x;
  else
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(private.person_summary(p.id, u.firm_id) order by array_position(v_ids, p.id)), '[]'::jsonb)
    into v_res
    from public.people p
    where p.id = any (coalesce(v_ids, '{}')) and not p.hidden and private.is_listed(p.id);
  insert into public.search_log (user_id, firm_id, query, results)
  values (u.id, u.firm_id, private.log_query(q), jsonb_array_length(v_res));
  return v_res;
end $function$;

-- What search_log keeps of a search: a bank account number (9-18 digits that are not a mobile) only as its last 4.
create function private.log_query(p_query text) returns text
language sql immutable set search_path = '' as $$
  select case when d ~ '^[0-9]{9,18}$' and private.norm_phone(d) !~ '^[6-9][0-9]{9}$' then 'bank ••' || right(d, 4) else p_query end
  from (select regexp_replace(coalesce(p_query, ''), '[\s+()-]', '', 'g') as d) x
$$;
revoke execute on function private.log_query(text) from public, anon, authenticated;

update public.search_log set query = private.log_query(query) where query is distinct from private.log_query(query);

-------------------------------------------------------------------------------
-- 3. Staff sign-in: an unknown mobile now gets the same answers as a real one ("locked" after 5 wrong in
--    30 minutes, and after 10 wrong), so the answers no longer reveal which mobiles are staff logins.
-------------------------------------------------------------------------------
create or replace function public.staff_sign_in(p_phone text, p_pin text) returns text
language plpgsql security definer set search_path = '' as $function$
declare v_uid uuid := auth.uid(); v_anon boolean; v_phone text := left(private.norm_phone(p_phone), 20);
  s public.staff_pins; v_wrong int;
begin
  select is_anonymous into v_anon from auth.users where id = v_uid;
  if v_uid is null or not coalesce(v_anon, false) then raise exception 'saakh:not_allowed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if (select count(*) from public.staff_pin_attempts where not ok and at > now() - interval '10 minutes') >= 300 then
    return 'busy';
  end if;
  if (select count(*) from public.staff_pin_attempts where device_user = v_uid and not ok and at > now() - interval '10 minutes') >= 5 then
    return 'too_many';
  end if;
  select * into s from public.staff_pins where phone = v_phone for update;
  if not found then
    insert into public.staff_pin_attempts (phone, device_user, ok) values (v_phone, v_uid, false);
    -- Answer as a real PIN would: locked for 30 minutes from the 5th wrong try, for good from the 10th.
    return case
      when (select count(*) from public.staff_pin_attempts where phone = v_phone and not ok) >= 10 then 'locked'
      when (select count(*) from public.staff_pin_attempts where phone = v_phone and not ok) >= 5
       and (select at from public.staff_pin_attempts where phone = v_phone and not ok order by at offset 4 limit 1) > now() - interval '30 minutes'
        then 'locked'
      else 'wrong' end;
  end if;
  if s.locked_until > now() then
    insert into public.staff_pin_attempts (phone, device_user, ok) values (v_phone, v_uid, false);
    return 'locked';
  end if;
  if s.pin_hash is distinct from extensions.crypt(coalesce(p_pin, ''), s.pin_hash) then
    v_wrong := s.wrong_count + 1;
    update public.staff_pins set wrong_count = v_wrong,
      locked_until = case when v_wrong >= 10 then 'infinity'::timestamptz
                          when v_wrong = 5 then now() + interval '30 minutes' else locked_until end
      where id = s.id;
    insert into public.staff_pin_attempts (phone, device_user, ok) values (v_phone, v_uid, false);
    return case when v_wrong >= 10 or v_wrong = 5 then 'locked' else 'wrong' end;
  end if;
  update public.staff_pins set wrong_count = 0, locked_until = null where id = s.id;
  insert into public.staff_pin_attempts (phone, device_user, ok) values (v_phone, v_uid, true);
  delete from public.staff_requests where staff_pin_id = s.id or device_user = v_uid;
  insert into public.staff_requests (staff_pin_id, device_user, expires_at) values (s.id, v_uid, now() + interval '30 minutes');
  return 'waiting';
end $function$;

-------------------------------------------------------------------------------
-- 4. Names and places: invisible and text-direction characters are removed, control characters refused,
--    and at least one letter or digit is needed (so a name can't look blank or reversed to other lathis).
-------------------------------------------------------------------------------
create or replace function private.clean_text(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function private.valid_name(p text) returns text
language plpgsql immutable set search_path = '' as $function$
declare n text := private.clean_text(p);
begin
  if char_length(n) not between 2 and 100 or n ~ '[[:cntrl:]]' or n !~ '[[:alnum:]]' then raise exception 'saakh:invalid_name'; end if;
  return n;
end $function$;

create or replace function private.valid_place(p text) returns text
language plpgsql immutable set search_path = '' as $function$
declare n text := nullif(private.clean_text(p), '');
begin
  if n is not null and (char_length(n) not between 2 and 200 or n ~ '[[:cntrl:]]' or n !~ '[[:alnum:]]') then
    raise exception 'saakh:invalid_site_location';
  end if;
  return n;
end $function$;
revoke execute on function private.clean_text(text) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 5. Admin reasons are kept to 300 letters in the admin log; support contacts are kept small.
-------------------------------------------------------------------------------
create or replace function private.log_admin(p_action text, p_target text, p_reason text) returns void
language sql security definer set search_path = '' as $$
  insert into public.admin_log (admin_id, action, target, reason)
  values (auth.uid(), p_action, p_target, nullif(left(btrim(coalesce(p_reason, '')), 300), ''))
$$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $function$
declare v text := p_value #>> '{}';
begin
  perform private.admin();
  if not exists (select 1 from public.settings where key = p_key) then raise exception 'saakh:not_found'; end if;
  if p_value is null then raise exception 'saakh:invalid_setting'; end if;
  if p_key in ('page_open_limit_per_hour', 'typed_search_limit_per_hour', 'membership_price_inr', 'terms_version') then
    if jsonb_typeof(p_value) <> 'number' or v !~ '^[1-9][0-9]{0,8}$' then raise exception 'saakh:invalid_setting'; end if;
  elsif p_key = 'support_contacts' then
    if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 10 or char_length(p_value::text) > 2000 then
      raise exception 'saakh:invalid_setting';
    end if;
  elsif p_key in ('payment_whatsapp', 'help_whatsapp') then
    if jsonb_typeof(p_value) <> 'string' or not (v ~ '^[6-9][0-9]{9}$' or (p_key = 'help_whatsapp' and v = '')) then
      raise exception 'saakh:invalid_setting';
    end if;
  elsif jsonb_typeof(p_value) <> 'string' or char_length(v) > 500 then
    raise exception 'saakh:invalid_setting';
  end if;
  update public.settings set value = p_value where key = p_key;
  perform private.log_admin('setting_changed', p_key, null);
end $function$;

-------------------------------------------------------------------------------
-- 6. Person photos: a member can open only the photo of a record they can see (not every file in the
--    bucket, such as replaced, held or erased ones). A person's folder holds at most 5 files.
-------------------------------------------------------------------------------
create function private.photo_reader(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.app_users u
      where u.id = auth.uid() and (u.kind = 'admin' or (private.usable(u.firm_id) and exists (
        select 1 from public.people p
        where p.photo_path = p_name and not p.hidden
          and (private.is_listed(p.id) or exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = u.firm_id))))))
    -- An owner who may change the photo sees the files they upload, and the old one they delete.
    or private.photo_writer(p_name)
$$;

create function private.photo_can_add(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.photo_writer(p_name)
     and (select count(*) from storage.objects
          where bucket_id = 'person-photos' and name like split_part(p_name, '/', 1) || '/%') < 5
$$;

drop policy "person photos: members read" on storage.objects;
create policy "person photos: members read" on storage.objects for select to authenticated
  using (bucket_id = 'person-photos' and private.photo_reader(name));
drop policy "person photos: owner uploads" on storage.objects;
create policy "person photos: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'person-photos' and private.photo_can_add(name));
drop function private.photo_reader();

revoke execute on function private.photo_reader(text), private.photo_can_add(text) from public, anon, authenticated;
grant execute on function private.photo_reader(text), private.photo_can_add(text) to authenticated;

-------------------------------------------------------------------------------
-- 7. Locking:
--    * by record id, only a record the lathi can see (listed, or its own lock);
--    * a record's details are rewritten only when every lock on it was "added by mistake" (not when the
--      admin is checking a lock: that one is on hold, not gone).
-------------------------------------------------------------------------------
create or replace function public.lock_person(p_phone text, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null, p_site_location text default null, p_note text default null, p_person_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.valid_bank(p_bank_account); v_hash text := private.bank_fingerprint(p_bank_account);
  v_site text := private.valid_place(p_site_location);
  v_note text := private.valid_note(p_note); by_phone uuid; by_gst uuid; by_bank uuid; v_pid uuid; v_found uuid[];
begin
  if p_person_id is not null then
    select id into v_pid from public.people where id = p_person_id;
    if v_pid is null or not (private.is_listed(v_pid)
        or exists (select 1 from public.locks where person_id = v_pid and firm_id = u.firm_id)) then
      raise exception 'saakh:not_found';
    end if;
  else
    select id into by_phone from public.people where phone = v_phone;
    if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
    if v_hash is not null then select id into by_bank from public.people where bank_hash = v_hash; end if;
    if (select count(distinct x) from unnest(array[by_phone, by_gst, by_bank]) x) > 1 then raise exception 'saakh:conflict'; end if;
    v_pid := coalesce(by_phone, by_gst, by_bank);
  end if;

  if v_pid is null then
    begin
      insert into public.people (phone, name, gst, aadhaar_last4, bank_last4, bank_hash, site_location, added_by_firm)
      values (v_phone, v_name, v_gst, v_a4, right(v_bank, 4), v_hash, v_site, u.firm_id) returning id into v_pid;
    exception when unique_violation then
      select array_agg(distinct id) into v_found from public.people
        where phone = v_phone or gst = v_gst or bank_hash = v_hash;
      if cardinality(v_found) is distinct from 1 then raise exception 'saakh:conflict'; end if;
      v_pid := v_found[1];
    end;
  else
    if (select hidden from public.people where id = v_pid)
       or exists (select 1 from public.locks where person_id = v_pid and firm_id = u.firm_id and admin_hidden) then
      raise exception 'saakh:record_on_hold';
    end if;
    if p_person_id is null and not exists (select 1 from public.locks where person_id = v_pid and not hidden) then
      update public.people set phone = v_phone, name = v_name, gst = v_gst, aadhaar_last4 = v_a4,
        bank_last4 = right(v_bank, 4), bank_hash = v_hash, site_location = v_site, photo_path = null, added_by_firm = u.firm_id
        where id = v_pid;
    end if;
  end if;

  if exists (select 1 from public.locks where firm_id = u.firm_id and person_id = v_pid and is_locked) then
    raise exception 'saakh:already_locked';
  end if;
  insert into public.locks (firm_id, person_id, is_locked, note, locked_at)
  values (u.firm_id, v_pid, true, v_note, now())
  on conflict (firm_id, person_id) do update
    set is_locked = true, note = excluded.note, locked_at = now(),
        unlock_reason = null, unlock_note = null, unlocked_at = null, hidden = false;
  insert into public.lock_history (firm_id, person_id, event, note, by_user) values (u.firm_id, v_pid, 'locked', v_note, u.id);
  return v_pid;
end $function$;

-------------------------------------------------------------------------------
-- 8. An unlock always says why (the website always sent one; now the database insists too).
-------------------------------------------------------------------------------
create or replace function public.unlock_person(p_person_id uuid, p_reason public.unlock_reason default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true); v_note text := private.valid_note(p_note);
begin
  update public.locks
    set is_locked = false, unlock_reason = p_reason, unlock_note = v_note, unlocked_at = now(),
        hidden = coalesce(p_reason = 'added_by_mistake', false)
    where firm_id = u.firm_id and person_id = p_person_id and is_locked;
  if not found then raise exception 'saakh:not_locked'; end if;
  if p_reason is null then raise exception 'saakh:reason_required'; end if;
  insert into public.lock_history (firm_id, person_id, event, reason, note, by_user)
  values (u.firm_id, p_person_id, 'unlocked', p_reason, v_note, u.id);
end $function$;
