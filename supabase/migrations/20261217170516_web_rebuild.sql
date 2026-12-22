-- Web rebuild (2026-12-17): Google sign-in for everyone, new person details (bank account, site location, photo),
-- unlock notes, subscriptions that end at midnight India time, and the extras the owner dropped
-- (lookup counter, lathi photo, Android version settings). Rules stay in the database; the website only calls functions.

-------------------------------------------------------------------------------
-- 1. What the owner dropped
-------------------------------------------------------------------------------

drop function public.record_lookup(uuid);
drop table public.lookup_log;

-- Lathi photos: rules and function removed. The empty 'firm-photos' bucket stays (Supabase blocks deleting it
-- from SQL); with no rules left, nobody can read or write it.
drop policy "firm photos: members read" on storage.objects;
drop policy "firm photos: master uploads" on storage.objects;
drop policy "firm photos: master replaces" on storage.objects;
drop policy "firm photos: master deletes" on storage.objects;
drop policy "firm photos: admin deletes" on storage.objects;
drop function public.update_firm_photo(text);
drop function private.photo_folder();
alter table public.firms drop column photo_path;

delete from public.settings where key in ('app_latest_version', 'app_download_url');

-- Replaced below with new signatures.
drop function public.join_as_staff(text, text);
drop function public.check_person(text, text, text, text);
drop function public.lock_person(text, text, text, text, text, uuid);
drop function public.unlock_person(uuid, public.unlock_reason);
drop function public.update_person_name(uuid, text);
drop function public.admin_update_person(uuid, text, text, text, text, text);

-------------------------------------------------------------------------------
-- 2. New details
-------------------------------------------------------------------------------

alter table public.people
  add column bank_account text unique check (bank_account ~ '^[0-9]{9,18}$'),
  add column site_location text check (char_length(site_location) between 2 and 200),
  add column photo_path text;
alter table public.app_users add column phone text check (phone ~ '^[6-9][0-9]{9}$');
alter table public.locks add column unlock_note text check (char_length(unlock_note) <= 300);
alter table public.lock_history add column note text check (char_length(note) <= 300);

-------------------------------------------------------------------------------
-- 3. Helpers
-------------------------------------------------------------------------------

-- Dates follow India time, so a subscription ends at midnight IST, not at 05:30 IST (UTC midnight).
create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- A lathi may use Saakh while it is active (or payment due) and paid up to today.
create function private.usable(p_firm uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.firms where id = p_firm
    and status in ('active', 'payment_due') and paid_until >= private.today())
$$;

-- The calling lathi member. Raises unless their lathi may use Saakh today.
create or replace function private.member(p_need_master boolean default false) returns public.app_users
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users; f public.firms;
begin
  select * into u from public.app_users where id = auth.uid();
  if not found or u.kind = 'admin' then raise exception 'saakh:not_member'; end if;
  select * into f from public.firms where id = u.firm_id;
  if f.status = 'unpaid' or (f.status in ('active', 'payment_due') and (f.paid_until is null or f.paid_until < private.today())) then
    raise exception 'saakh:subscription_ended';
  end if;
  if f.status not in ('active', 'payment_due') then raise exception 'saakh:firm_inactive'; end if;
  if p_need_master and u.kind <> 'master' then raise exception 'saakh:master_only'; end if;
  return u;
end $$;

create function private.valid_bank(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare b text := nullif(regexp_replace(coalesce(p, ''), '[\s-]', '', 'g'), '');
begin
  if b is not null and b !~ '^[0-9]{9,18}$' then raise exception 'saakh:invalid_bank_account'; end if;
  return b;
end $$;

create function private.valid_place(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := nullif(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), '');
begin
  if n is not null and char_length(n) not between 2 and 200 then raise exception 'saakh:invalid_site_location'; end if;
  return n;
end $$;

-- The lathi that added a person may correct the details until another lathi locks them.
create function private.can_edit_person(p_person uuid, p_firm uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p where p.id = p_person and p.added_by_firm = p_firm)
     and not exists (select 1 from public.locks l where l.person_id = p_person and l.firm_id <> p_firm)
$$;

-- Who may set a person's photo: an owner of a usable lathi that may edit the person,
-- or that has them locked while they still have no photo.
create function private.can_set_photo(p_person uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.app_users u join public.people p on p.id = p_person
    where u.id = p_user and u.kind = 'master' and private.usable(u.firm_id)
      and (private.can_edit_person(p.id, u.firm_id)
           or (p.photo_path is null and exists (select 1 from public.locks l
                 where l.person_id = p.id and l.firm_id = u.firm_id and l.is_locked))))
$$;

-- Storage rules: who may see photos, and who may upload a file at this path ("<person id>/<name>.jpg").
create or replace function private.photo_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users u
    where u.id = auth.uid() and (u.kind = 'admin' or private.usable(u.firm_id)))
$$;

create function private.photo_writer(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(p_name, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]+\.jpg$' then
    return false;
  end if;
  return private.can_set_photo(split_part(p_name, '/', 1)::uuid, auth.uid());
end $$;

create or replace function private.person_summary(p_person uuid, p_firm uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4,
    'photo_path', p.photo_path,
    'lock_count', private.active_lock_count(p.id),
    'settled', exists (select 1 from public.locks l where l.person_id = p.id and not l.is_locked
        and not l.hidden and not l.admin_hidden and l.unlock_reason = 'paid_settled'),
    'locked_by_me', exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = p_firm and l.is_locked),
    'locked_by', coalesce((select jsonb_agg(jsonb_build_object('firm', f.name, 'location', f.location))
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden and not l.admin_hidden), '[]'::jsonb))
  from public.people p where p.id = p_person
$$;

-------------------------------------------------------------------------------
-- 4. Person photos bucket
-------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('person-photos', 'person-photos', false, 300000, array['image/jpeg'])
on conflict (id) do nothing;

create policy "person photos: members read" on storage.objects for select to authenticated
  using (bucket_id = 'person-photos' and private.photo_reader());
create policy "person photos: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'person-photos' and private.photo_writer(name));
create policy "person photos: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'person-photos' and private.photo_writer(name))
  with check (bucket_id = 'person-photos' and private.photo_writer(name));
create policy "person photos: admin deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'person-photos' and private.is_admin());

-------------------------------------------------------------------------------
-- 5. Account and staff (Google sign-in)
-------------------------------------------------------------------------------

create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', u.id, 'name', u.name, 'kind', u.kind, 'email', u.email, 'phone', u.phone,
    'firm', case when f.id is null then null else jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'reject_reason', f.reject_reason, 'paid_until', f.paid_until,
      'days_left', f.paid_until - private.today(), 'usable', private.usable(f.id), 'created_at', f.created_at) end)
  from public.app_users u left join public.firms f on f.id = u.firm_id
  where u.id = auth.uid()
$$;

-- Called after Google sign-in. Creates a waiting lathi with the caller as owner.
create or replace function public.register_firm(p_firm_name text, p_owner_name text, p_phone text,
  p_location text, p_terms_version int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_email text; v_confirmed timestamptz; v_anon boolean; v_firm uuid; v_phone text;
begin
  select email, email_confirmed_at, is_anonymous into v_email, v_confirmed, v_anon from auth.users where id = v_uid;
  if v_uid is null or coalesce(v_anon, true) or v_confirmed is null then raise exception 'saakh:email_not_confirmed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if p_terms_version is distinct from private.setting_int('terms_version') then raise exception 'saakh:terms_outdated'; end if;
  v_phone := private.valid_phone(p_phone);
  begin
    insert into public.firms (name, owner_name, location, phone, terms_version)
    values (private.valid_name(p_firm_name), private.valid_name(p_owner_name), private.valid_name(p_location),
            v_phone, p_terms_version)
    returning id into v_firm;
  exception when unique_violation then
    raise exception 'saakh:register_failed';  -- never reveal that the phone is already registered
  end;
  insert into public.app_users (id, name, email, phone, firm_id, kind)
  values (v_uid, private.valid_name(p_owner_name), v_email, v_phone, v_firm, 'master');
  return v_firm;
end $$;

-- Staff sign in with their own Google account and type the owner's one-time code. The code is the approval.
-- Returns a status instead of raising for a wrong code, so the failed attempt is kept (a raise would undo it).
create function public.join_as_staff(p_code text, p_name text, p_phone text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_email text; v_ok boolean; c public.staff_codes;
  v_name text := private.valid_name(p_name); v_phone text := private.valid_phone(p_phone);
begin
  select email, email_confirmed_at is not null and not coalesce(is_anonymous, false) into v_email, v_ok
    from auth.users where id = v_uid;
  if v_uid is null or not coalesce(v_ok, false) then raise exception 'saakh:not_allowed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if (select count(*) from public.join_attempts where user_id = v_uid and at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.join_attempts where at > now() - interval '10 minutes') >= 300 then
    return 'too_many_attempts';
  end if;
  select * into c from public.staff_codes
    where code = btrim(coalesce(p_code, '')) and used_at is null and expires_at > now() for update;
  if not found then
    insert into public.join_attempts (user_id) values (v_uid);
    return 'bad_code';
  end if;
  if not private.usable(c.firm_id) then return 'firm_inactive'; end if;
  if (select count(*) from public.app_users where firm_id = c.firm_id and kind = 'staff') >= 5 then return 'staff_full'; end if;
  insert into public.app_users (id, name, email, phone, firm_id, kind) values (v_uid, v_name, v_email, v_phone, c.firm_id, 'staff');
  update public.staff_codes set used_at = now(), used_by = v_uid where id = c.id;
  return 'ok';
end $$;

create or replace function public.list_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'email', email,
      'joined_at', created_at) order by created_at, name)
    from public.app_users where firm_id = u.firm_id and kind = 'staff'), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 6. Search and the person page
-------------------------------------------------------------------------------

-- Phone, bank account, Aadhaar last 4, GST or name. Only listed people are found. Over-long queries return nothing.
create or replace function public.search_people(p_query text) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
      where p.phone = private.norm_phone(d) or p.bank_account = d;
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
end $$;

-- A lathi can always open a person it has a lock on, even one on hold. Others only see listed people.
create or replace function public.open_person(p_person_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
      'aadhaar_last4', p.aadhaar_last4, 'bank_account', p.bank_account, 'site_location', p.site_location,
      'photo_path', p.photo_path),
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
        'event', h.event, 'reason', h.reason, 'note', h.note, 'at', h.at, 'firm', f.name, 'location', f.location)
        order by h.at desc, h.id desc)
        from (select * from public.lock_history hh where hh.person_id = p.id
              and (hh.firm_id = u.firm_id or not exists (select 1 from public.locks l
                   where l.firm_id = hh.firm_id and l.person_id = hh.person_id and (l.hidden or l.admin_hidden)))
              order by hh.at desc, hh.id desc limit 50) h
        join public.firms f on f.id = h.firm_id), '[]'::jsonb));
end $$;

-------------------------------------------------------------------------------
-- 7. Locking
-------------------------------------------------------------------------------

-- Before saving: is this person already on Saakh?
-- match = 'phone' | 'gst' | 'bank' | 'possible' | 'none' | 'conflict' | 'on_hold'. Counts as a search (limit and log).
create function public.check_person(p_phone text, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null, p_bank_account text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.valid_bank(p_bank_account);
  by_phone uuid; by_gst uuid; by_bank uuid; v_match uuid; v_possible uuid; v_res jsonb;
begin
  if (select count(*) from public.search_log where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('typed_search_limit_per_hour') then
    raise exception 'saakh:search_limit';
  end if;

  select id into by_phone from public.people where phone = v_phone;
  if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
  if v_bank is not null then select id into by_bank from public.people where bank_account = v_bank; end if;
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
end $$;

-- Lock a person. Pass p_person_id only after the owner confirmed a 'possible' match, or to lock from a person's page.
-- Otherwise the server finds the person by phone, GST or bank account, or creates them.
create function public.lock_person(p_phone text, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null, p_site_location text default null, p_note text default null,
  p_person_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.valid_bank(p_bank_account); v_site text := private.valid_place(p_site_location);
  v_note text := private.valid_note(p_note); by_phone uuid; by_gst uuid; by_bank uuid; v_pid uuid; v_found uuid[];
begin
  if p_person_id is not null then
    select id into v_pid from public.people where id = p_person_id;
    if v_pid is null then raise exception 'saakh:not_found'; end if;
  else
    select id into by_phone from public.people where phone = v_phone;
    if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
    if v_bank is not null then select id into by_bank from public.people where bank_account = v_bank; end if;
    if (select count(distinct x) from unnest(array[by_phone, by_gst, by_bank]) x) > 1 then raise exception 'saakh:conflict'; end if;
    v_pid := coalesce(by_phone, by_gst, by_bank);
  end if;

  if v_pid is null then
    begin
      insert into public.people (phone, name, gst, aadhaar_last4, bank_account, site_location, added_by_firm)
      values (v_phone, v_name, v_gst, v_a4, v_bank, v_site, u.firm_id) returning id into v_pid;
    exception when unique_violation then
      -- Another lathi saved the same person a moment ago: join that record if it is clearly the same one.
      select array_agg(distinct id) into v_found from public.people
        where phone = v_phone or gst = v_gst or bank_account = v_bank;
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
        bank_account = v_bank, site_location = v_site, photo_path = null, added_by_firm = u.firm_id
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
end $$;

-- Only the lathi's own lock. "Added by mistake" hides it from everyone.
create function public.unlock_person(p_person_id uuid, p_reason public.unlock_reason default null,
  p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_note text := private.valid_note(p_note);
begin
  update public.locks
    set is_locked = false, unlock_reason = p_reason, unlock_note = v_note, unlocked_at = now(),
        hidden = coalesce(p_reason = 'added_by_mistake', false)
    where firm_id = u.firm_id and person_id = p_person_id and is_locked;
  if not found then raise exception 'saakh:not_locked'; end if;
  insert into public.lock_history (firm_id, person_id, event, reason, note, by_user)
  values (u.firm_id, p_person_id, 'unlocked', p_reason, v_note, u.id);
end $$;

create or replace function public.my_locks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'phone', p.phone, 'photo_path', p.photo_path,
      'lock_count', private.active_lock_count(p.id),
      'locked_at', l.locked_at, 'on_hold', l.admin_hidden or p.hidden) order by l.locked_at desc, p.name)
    from public.locks l join public.people p on p.id = l.person_id
    where l.firm_id = u.firm_id and l.is_locked), '[]'::jsonb);
end $$;

-- The adding lathi's owner corrects a person's details (not the phone) until another lathi locks them.
create function public.update_person(p_person_id uuid, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null, p_bank_account text default null, p_site_location text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  if not private.can_edit_person(p_person_id, u.firm_id) then raise exception 'saakh:not_allowed'; end if;
  begin
    update public.people set name = private.valid_name(p_name), gst = private.valid_gst(p_gst),
      aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4), bank_account = private.valid_bank(p_bank_account),
      site_location = private.valid_place(p_site_location)
      where id = p_person_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
end $$;

-- Called after the website uploaded the photo to "<person id>/<name>.jpg" in the person-photos bucket.
create function public.set_person_photo(p_person_id uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  if not private.can_set_photo(p_person_id, u.id) then raise exception 'saakh:not_allowed'; end if;
  if coalesce(p_path, '') !~ ('^' || p_person_id::text || '/[A-Za-z0-9_-]+\.jpg$') then
    raise exception 'saakh:invalid_photo_path';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'person-photos' and name = p_path) then
    raise exception 'saakh:photo_not_uploaded';
  end if;
  update public.people set photo_path = p_path where id = p_person_id;
end $$;

-------------------------------------------------------------------------------
-- 8. Admin
-------------------------------------------------------------------------------

create or replace function public.admin_set_firm_status(p_firm_id uuid, p_status public.firm_status,
  p_reason text default null, p_paid_until date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_people uuid[]; v_paid date;
begin
  perform private.admin();
  if p_status = 'waiting' then raise exception 'saakh:invalid_status'; end if;
  select coalesce(p_paid_until, paid_until) into v_paid from public.firms where id = p_firm_id;
  if not found then raise exception 'saakh:not_found'; end if;

  if p_status = 'removed' then
    -- Erase the lathi, its logins, its locks, and anyone no other lathi has on record.
    select array_agg(person_id) into v_people from public.locks where firm_id = p_firm_id;
    delete from auth.users where id in (select id from public.app_users where firm_id = p_firm_id);
    delete from public.firms where id = p_firm_id;
    delete from public.people p where p.id = any (coalesce(v_people, '{}'))
      and not exists (select 1 from public.locks l where l.person_id = p.id);
    perform private.log_admin('firm_removed', p_firm_id::text, p_reason);
    return;
  end if;

  if p_status = 'rejected' and nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'saakh:reason_required';
  end if;
  if p_status in ('active', 'payment_due') and (v_paid is null or v_paid < private.today()) then
    raise exception 'saakh:paid_until_required';
  end if;
  update public.firms
    set status = p_status,
        reject_reason = case when p_status = 'rejected' then left(btrim(p_reason), 300) else null end,
        paid_until = v_paid
    where id = p_firm_id;
  perform private.log_admin('firm_' || p_status::text, p_firm_id::text, p_reason);
end $$;

create or replace function public.admin_find_people(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := btrim(coalesce(p_query, '')); d text := private.norm_phone(p_query);
  b text := regexp_replace(coalesce(p_query, ''), '[\s-]', '', 'g');
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone,
      'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4, 'bank_account', p.bank_account,
      'site_location', p.site_location, 'photo_path', p.photo_path, 'hidden', p.hidden,
      'lock_count', private.active_lock_count(p.id),
      'locks', coalesce((select jsonb_agg(jsonb_build_object('firm_id', f.id, 'firm', f.name,
          'is_locked', l.is_locked, 'hidden', l.hidden, 'admin_hidden', l.admin_hidden,
          'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
          from public.locks l join public.firms f on f.id = l.firm_id where l.person_id = p.id), '[]'::jsonb)) order by p.name)
    from (select * from public.people p
          where p.phone = d or p.gst = upper(replace(q, ' ', '')) or (b <> '' and p.bank_account = b)
             or (char_length(q) >= 3 and p.name ilike '%' || private.like_escape(q) || '%')
          limit 50) p), '[]'::jsonb);
end $$;

-- The admin may correct every detail, the phone too, and remove a wrong photo.
create function public.admin_update_person(p_person_id uuid, p_name text, p_phone text, p_gst text default null,
  p_aadhaar_last4 text default null, p_bank_account text default null, p_site_location text default null,
  p_remove_photo boolean default false, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  begin
    update public.people set name = private.valid_name(p_name), phone = private.valid_phone(p_phone),
      gst = private.valid_gst(p_gst), aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4),
      bank_account = private.valid_bank(p_bank_account), site_location = private.valid_place(p_site_location),
      photo_path = case when coalesce(p_remove_photo, false) then null else photo_path end
      where id = p_person_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_corrected', p_person_id::text, p_reason);
end $$;

create or replace function public.get_public_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(key, value) from public.settings
  where key in ('support_contacts', 'terms_version', 'membership_price_inr', 'payment_whatsapp', 'payment_message')
$$;

-- Each setting only takes the kind of value it expects.
create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := p_value #>> '{}';
begin
  perform private.admin();
  if not exists (select 1 from public.settings where key = p_key) then raise exception 'saakh:not_found'; end if;
  if p_value is null then raise exception 'saakh:invalid_setting'; end if;
  if p_key in ('page_open_limit_per_hour', 'typed_search_limit_per_hour', 'membership_price_inr', 'terms_version') then
    if jsonb_typeof(p_value) <> 'number' or v !~ '^[1-9][0-9]{0,8}$' then raise exception 'saakh:invalid_setting'; end if;
  elsif p_key = 'support_contacts' then
    if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 10 then raise exception 'saakh:invalid_setting'; end if;
  elsif jsonb_typeof(p_value) <> 'string' or char_length(v) > 500 then
    raise exception 'saakh:invalid_setting';
  end if;
  update public.settings set value = p_value where key = p_key;
  perform private.log_admin('setting_changed', p_key, null);
end $$;

-------------------------------------------------------------------------------
-- 9. Nightly clean-up (scheduled at 03:00 India time in 20261112172352_jobs_storage.sql)
-------------------------------------------------------------------------------

create or replace function private.daily_maintenance() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.search_log where at < now() - interval '1 month';
  delete from public.person_views where at < now() - interval '2 days';
  delete from public.join_attempts where at < now() - interval '1 day';
  delete from public.staff_codes where expires_at < now() - interval '1 day';
  -- Google sign-ins that never registered or joined a lathi are removed after 7 days.
  delete from auth.users a where a.created_at < now() - interval '7 days'
    and not exists (select 1 from public.app_users u where u.id = a.id);
  -- Subscription states follow the paid-until date (India time).
  update public.firms set status = 'unpaid'
    where status in ('active', 'payment_due') and paid_until < private.today();
  update public.firms set status = 'payment_due'
    where status = 'active' and paid_until <= private.today() + 15;
  update public.firms set status = 'active'
    where status = 'payment_due' and paid_until > private.today() + 15;
  -- People with no active lock and no activity for 3 years are erased.
  delete from public.people p
    where not exists (select 1 from public.locks l where l.person_id = p.id and l.is_locked)
      and greatest(p.created_at, coalesce((select max(h.at) from public.lock_history h where h.person_id = p.id), p.created_at))
          < now() - interval '3 years';
end $$;

-------------------------------------------------------------------------------
-- 10. Close every function, then open only what the website may call
-------------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

grant execute on function public.get_public_settings() to anon, authenticated;
grant execute on function
  public.me(),
  public.register_firm(text, text, text, text, int),
  public.create_staff_code(),
  public.join_as_staff(text, text, text),
  public.list_staff(),
  public.remove_staff(uuid),
  public.search_people(text),
  public.open_person(uuid),
  public.check_person(text, text, text, text, text),
  public.lock_person(text, text, text, text, text, text, text, uuid),
  public.unlock_person(uuid, public.unlock_reason, text),
  public.my_locks(),
  public.update_person(uuid, text, text, text, text, text),
  public.set_person_photo(uuid, text),
  public.admin_list_firms(public.firm_status),
  public.admin_set_firm_status(uuid, public.firm_status, text, date),
  public.admin_find_people(text),
  public.admin_update_person(uuid, text, text, text, text, text, text, boolean, text),
  public.admin_hide_person(uuid, boolean, text),
  public.admin_hide_lock(uuid, uuid, boolean, text),
  public.admin_erase_person(uuid, text),
  public.admin_set_setting(text, jsonb),
  public.admin_get_settings(),
  public.admin_log_entries(int),
  public.admin_dashboard(),
  public.admin_health()
to authenticated;

-- The storage rules run as the signed-in user, so they need these three.
grant execute on function private.photo_reader(), private.photo_writer(text), private.is_admin() to authenticated;
