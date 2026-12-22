-- 2026-12-20 (owner's choice after the legal research): Saakh no longer keeps full bank account numbers.
-- A bank account number is "sensitive personal data" under the SPDI Rules 2011, so only two things are kept:
--   bank_last4  the last 4 digits, the only part anyone is shown;
--   bank_hash   a scrambled check (HMAC-SHA256 with a secret key kept in Supabase Vault), used to stop duplicates and to
--               find a person by their full number. Without the key it can't be turned back into the number or rebuilt.
-- The key is made here, inside the database, so it is never in any file; the live project makes its own.
-- update_person and admin_update_person: an empty bank field now means "keep" (the website never has the full number);
-- the new p_remove_bank flag removes it.

-------------------------------------------------------------------------------
-- 1. The key and the scrambled check
-------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'bank_fingerprint_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'bank_fingerprint_key',
      'Key for public.people.bank_hash (HMAC-SHA256). Changing it breaks duplicate checks by bank account.');
  end if;
end $$;

create or replace function private.bank_fingerprint(p text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare b text := private.valid_bank(p); k text;
begin
  if b is null then return null; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'bank_fingerprint_key';
  if k is null then raise exception 'saakh:bank_key_missing'; end if;
  return encode(extensions.hmac(b, k, 'sha256'), 'hex');
end $$;
revoke execute on function private.bank_fingerprint(text) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 2. New columns, filled from the old one, then the full numbers are dropped
-------------------------------------------------------------------------------
alter table public.people
  add column bank_last4 text check (bank_last4 ~ '^[0-9]{4}$'),
  add column bank_hash text check (bank_hash ~ '^[0-9a-f]{64}$'),
  add constraint people_bank_pair check ((bank_last4 is null) = (bank_hash is null));

update public.people set bank_last4 = right(bank_account, 4), bank_hash = private.bank_fingerprint(bank_account)
  where bank_account is not null;

create unique index people_bank_hash_key on public.people (bank_hash);

-------------------------------------------------------------------------------
-- 3. Every function that used the full number
-------------------------------------------------------------------------------
create or replace function public.check_person(p_phone text, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.bank_fingerprint(p_bank_account);
  by_phone uuid; by_gst uuid; by_bank uuid; v_match uuid; v_possible uuid; v_res jsonb;
begin
  if (select count(*) from public.search_log where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('typed_search_limit_per_hour') then
    raise exception 'saakh:search_limit';
  end if;

  select id into by_phone from public.people where phone = v_phone;
  if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
  if v_bank is not null then select id into by_bank from public.people where bank_hash = v_bank; end if;
  v_match := coalesce(by_phone, by_gst, by_bank);

  if (select count(distinct x) from unnest(array[by_phone, by_gst, by_bank]) x) > 1 then
    v_res := jsonb_build_object('match', 'conflict');
  elsif v_match is not null
        and ((select hidden from public.people where id = v_match)
             or exists (select 1 from public.locks where person_id = v_match and firm_id = u.firm_id and admin_hidden)) then
    v_res := jsonb_build_object('match', 'on_hold');
  elsif v_match is not null and private.is_listed(v_match) then
    v_res := jsonb_build_object('match', case when by_phone is not null then 'phone' when by_gst is not null then 'gst' else 'bank' end,
                                'person', private.person_summary(v_match, u.firm_id));
  elsif v_match is not null then
    v_res := jsonb_build_object('match', 'none');  -- a leftover of a mistaken entry counts as new
  else
    if v_a4 is not null then
      select id into v_possible from public.people p
        where p.aadhaar_last4 = v_a4 and not p.hidden and private.is_listed(p.id)
          and extensions.similarity(p.name, v_name) > 0.4
        order by extensions.similarity(p.name, v_name) desc limit 1;
    end if;
    v_res := case when v_possible is not null
      then jsonb_build_object('match', 'possible', 'person', private.person_summary(v_possible, u.firm_id))
      else jsonb_build_object('match', 'none') end;
  end if;

  insert into public.search_log (user_id, firm_id, query, results)
  values (u.id, u.firm_id, v_phone, case when v_res ? 'person' then 1 else 0 end);
  return v_res;
end $function$;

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
    -- Aadhaar last 4: many people share them, so at most 20, by name.
    select array_agg(x.id) into v_ids from (
      select p.id from public.people p
      where p.aadhaar_last4 = d and not p.hidden and private.is_listed(p.id)
      order by p.name limit 20) x;
  elsif d ~ '^[0-9]+$' then
    -- A phone or a bank account (a 10-digit number can be either). Incomplete numbers return nothing and are not logged.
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
  insert into public.search_log (user_id, firm_id, query, results) values (u.id, u.firm_id, q, jsonb_array_length(v_res));
  return v_res;
end $function$;

create or replace function public.lock_person(p_phone text, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null, p_site_location text default null, p_note text default null, p_person_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.valid_bank(p_bank_account); v_hash text := private.bank_fingerprint(p_bank_account);
  v_site text := private.valid_place(p_site_location);
  v_note text := private.valid_note(p_note); by_phone uuid; by_gst uuid; by_bank uuid; v_pid uuid; v_found uuid[];
begin
  if p_person_id is not null then
    select id into v_pid from public.people where id = p_person_id;
    if v_pid is null then raise exception 'saakh:not_found'; end if;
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
      -- Another lathi saved the same person a moment ago: join that record if it is clearly the same one.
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
    if p_person_id is null and not private.is_listed(v_pid) then
      -- Leftover of a mistaken entry: the record takes the new details and loses the old photo.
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

-- Editing: one more argument, so the old version is dropped first (its grant goes with it and is given again below).
drop function public.update_person(uuid, text, text, text, text, text);
create function public.update_person(p_person_id uuid, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null, p_site_location text default null, p_remove_bank boolean default false) returns void
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true); v_bank text := private.valid_bank(p_bank_account);
begin
  if not private.can_edit_person(p_person_id, u.firm_id) then raise exception 'saakh:not_allowed'; end if;
  begin
    update public.people set name = private.valid_name(p_name), gst = private.valid_gst(p_gst),
      aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4),
      bank_last4 = case when coalesce(p_remove_bank, false) then null when v_bank is not null then right(v_bank, 4) else bank_last4 end,
      bank_hash = case when coalesce(p_remove_bank, false) then null when v_bank is not null then private.bank_fingerprint(v_bank) else bank_hash end,
      site_location = private.valid_place(p_site_location)
      where id = p_person_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
end $function$;

drop function public.admin_update_person(uuid, text, text, text, text, text, text, boolean, text);
create function public.admin_update_person(p_person_id uuid, p_name text, p_phone text, p_gst text default null,
  p_aadhaar_last4 text default null, p_bank_account text default null, p_site_location text default null,
  p_remove_photo boolean default false, p_reason text default null, p_remove_bank boolean default false) returns void
language plpgsql security definer set search_path = '' as $function$
declare v_bank text := private.valid_bank(p_bank_account);
begin
  perform private.admin();
  begin
    update public.people set name = private.valid_name(p_name), phone = private.valid_phone(p_phone),
      gst = private.valid_gst(p_gst), aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4),
      bank_last4 = case when coalesce(p_remove_bank, false) then null when v_bank is not null then right(v_bank, 4) else bank_last4 end,
      bank_hash = case when coalesce(p_remove_bank, false) then null when v_bank is not null then private.bank_fingerprint(v_bank) else bank_hash end,
      site_location = private.valid_place(p_site_location),
      photo_path = case when coalesce(p_remove_photo, false) then null else photo_path end
      where id = p_person_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_corrected', p_person_id::text, p_reason);
end $function$;

create or replace function public.open_person(p_person_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(); p public.people; mine public.locks; v_edit boolean;
begin
  if (select count(*) from public.person_views where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('page_open_limit_per_hour') then
    raise exception 'saakh:page_limit';
  end if;
  select * into p from public.people where id = p_person_id;
  select * into mine from public.locks where person_id = p_person_id and firm_id = u.firm_id;
  if p.id is null or not (mine.firm_id is not null or (not p.hidden and private.is_listed(p.id))) then
    raise exception 'saakh:not_found';
  end if;
  insert into public.person_views (user_id, person_id) values (u.id, p.id);
  v_edit := u.kind = 'master' and private.can_edit_person(p.id, u.firm_id);

  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst,
      'aadhaar_last4', p.aadhaar_last4, 'bank_last4', p.bank_last4,
      'site_location', p.site_location, 'photo_path', p.photo_path,
      'added_by', (select name from public.firms where id = p.added_by_firm)),
    'can_edit', v_edit,
    'can_add_photo', v_edit or (u.kind = 'master' and p.photo_path is null and coalesce(mine.is_locked, false)),
    'on_hold', p.hidden or coalesce(mine.admin_hidden, false),
    'lock_count', private.active_lock_count(p.id),
    'my_lock', case when mine.is_locked then jsonb_build_object('note', mine.note, 'locked_at', mine.locked_at) end,
    'other_locks', coalesce((select jsonb_agg(jsonb_build_object(
        'firm_id', f.id, 'firm', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
        'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden and not l.admin_hidden
          and l.firm_id <> u.firm_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'event', h.event, 'reason', h.reason, 'note', h.note, 'at', h.at, 'firm_id', h.firm_id, 'firm', f.name, 'location', f.location)
        order by h.at desc, h.id desc)
        from (select * from public.lock_history hh where hh.person_id = p.id
              and (hh.firm_id = u.firm_id or not exists (select 1 from public.locks l
                   where l.firm_id = hh.firm_id and l.person_id = hh.person_id and (l.hidden or l.admin_hidden)))
              order by hh.at desc, hh.id desc limit 50) h
        join public.firms f on f.id = h.firm_id), '[]'::jsonb));
end $function$;

create or replace function public.admin_find_people(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare q text := btrim(coalesce(p_query, '')); d text := private.norm_phone(p_query);
  b text := regexp_replace(coalesce(p_query, ''), '[\s-]', '', 'g');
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
             or (b ~ '^[0-9]{9,18}$' and p.bank_hash = private.bank_fingerprint(b))
             or (char_length(q) >= 3 and p.name ilike '%' || private.like_escape(q) || '%')
          limit 50) p), '[]'::jsonb);
end $function$;

-------------------------------------------------------------------------------
-- 4. The full numbers go (with their unique index and check)
-------------------------------------------------------------------------------
alter table public.people drop column bank_account;

-------------------------------------------------------------------------------
-- 5. Who may call what
-------------------------------------------------------------------------------
revoke execute on function public.update_person(uuid, text, text, text, text, text, boolean),
  public.admin_update_person(uuid, text, text, text, text, text, text, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.update_person(uuid, text, text, text, text, text, boolean),
  public.admin_update_person(uuid, text, text, text, text, text, text, boolean, text, boolean) to authenticated;
