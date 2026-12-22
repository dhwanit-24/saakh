-- Hardening after an edge-case review, plus the functions the admin screens need.
-- Note: Postgres gives every new function EXECUTE for everyone by default, and that default
-- cannot be removed per schema. So the end of this file closes all functions again and opens
-- only the intended ones. supabase/tests/10_access.sql fails if a function is left open.

-- A lock the admin has put on hold (e.g. the person withdrew consent from that firm).
-- Kept apart from "hidden" (a mistaken entry) so a firm can't lift the hold by re-locking.
alter table public.locks add column admin_hidden boolean not null default false;

-------------------------------------------------------------------------------
-- Helpers
-------------------------------------------------------------------------------

create or replace function private.active_lock_count(p_person uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.locks
  where person_id = p_person and is_locked and not hidden and not admin_hidden
$$;

-- Listed = some firm has a lock on record that others may see (locked now, or unlocked and kept
-- as history). A person with only mistaken or on-hold entries is not listed.
create function private.is_listed(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.locks where person_id = p_person and not hidden and not admin_hidden)
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users where id = auth.uid() and kind = 'admin')
$$;

create or replace function private.person_summary(p_person uuid, p_firm uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4,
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
-- Search and the person page
-------------------------------------------------------------------------------

-- Only listed people are found. Over-long queries return nothing.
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

  if d ~ '^[0-9]+$' then
    -- Incomplete numbers return nothing and are not logged.
    if private.norm_phone(d) !~ '^[6-9][0-9]{9}$' then return '[]'::jsonb; end if;
    select array_agg(p.id) into v_ids from public.people p where p.phone = private.norm_phone(d);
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

-- A firm can always open a person it has a lock on, even one on hold. Others only see listed people.
create or replace function public.open_person(p_person_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(); p public.people; mine public.locks;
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

  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst,
      'aadhaar_last4', p.aadhaar_last4,
      'can_edit_name', coalesce(u.kind = 'master' and p.added_by_firm = u.firm_id
        and not exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id <> u.firm_id), false)),
    'on_hold', p.hidden or coalesce(mine.admin_hidden, false),
    'lock_count', private.active_lock_count(p.id),
    'lookups_this_month', (select count(*) from public.lookup_log
        where person_id = p.id and month = date_trunc('month', now())::date),
    'my_lock', case when mine.is_locked then jsonb_build_object('note', mine.note, 'locked_at', mine.locked_at) end,
    'other_locks', coalesce((select jsonb_agg(jsonb_build_object(
        'firm_id', f.id, 'firm', f.name, 'location', f.location, 'phone', f.phone,
        'photo_path', f.photo_path, 'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden and not l.admin_hidden
          and l.firm_id <> u.firm_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'event', h.event, 'reason', h.reason, 'at', h.at, 'firm', f.name, 'location', f.location) order by h.at desc, h.id desc)
        from (select * from public.lock_history hh where hh.person_id = p.id
              and (hh.firm_id = u.firm_id or not exists (select 1 from public.locks l
                   where l.firm_id = hh.firm_id and l.person_id = hh.person_id and (l.hidden or l.admin_hidden)))
              order by hh.at desc, hh.id desc limit 50) h
        join public.firms f on f.id = h.firm_id), '[]'::jsonb));
end $$;

-- Only counts after the page was really opened by this user.
create or replace function public.record_lookup(p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member();
begin
  if not exists (select 1 from public.person_views
                 where user_id = u.id and person_id = p_person_id and at > now() - interval '1 hour') then
    raise exception 'saakh:not_found';
  end if;
  insert into public.lookup_log (firm_id, person_id, month)
  values (u.firm_id, p_person_id, date_trunc('month', now())::date)
  on conflict do nothing;
end $$;

-------------------------------------------------------------------------------
-- Locking
-------------------------------------------------------------------------------

-- match = 'phone' | 'gst' | 'possible' | 'none' | 'conflict' | 'on_hold'
create or replace function public.check_person(p_phone text, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  by_phone uuid; by_gst uuid; v_match uuid; v_possible uuid;
begin
  select id into by_phone from public.people where phone = v_phone;
  if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
  if by_phone is not null and by_gst is not null and by_phone <> by_gst then
    return jsonb_build_object('match', 'conflict');
  end if;
  v_match := coalesce(by_phone, by_gst);
  if v_match is not null then
    if (select hidden from public.people where id = v_match)
       or exists (select 1 from public.locks where person_id = v_match and firm_id = u.firm_id and admin_hidden) then
      return jsonb_build_object('match', 'on_hold');
    end if;
    -- A leftover of a mistaken entry is treated as new: lock_person reuses it with the new details.
    if not private.is_listed(v_match) then return jsonb_build_object('match', 'none'); end if;
    return jsonb_build_object('match', case when by_phone is not null then 'phone' else 'gst' end,
                              'person', private.person_summary(v_match, u.firm_id));
  end if;
  if v_a4 is not null then
    select id into v_possible from public.people p
      where p.aadhaar_last4 = v_a4 and not p.hidden and private.is_listed(p.id)
        and extensions.similarity(p.name, v_name) > 0.4
      order by extensions.similarity(p.name, v_name) desc limit 1;
    if v_possible is not null then
      return jsonb_build_object('match', 'possible', 'person', private.person_summary(v_possible, u.firm_id));
    end if;
  end if;
  return jsonb_build_object('match', 'none');
end $$;

-- Pass p_person_id only after the owner confirmed a 'possible' match, or to lock from a person's page.
create or replace function public.lock_person(p_phone text, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null, p_note text default null, p_person_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_note text := private.valid_note(p_note); by_phone uuid; by_gst uuid; v_pid uuid;
begin
  if p_person_id is not null then
    select id into v_pid from public.people where id = p_person_id;
    if v_pid is null then raise exception 'saakh:not_found'; end if;
  else
    select id into by_phone from public.people where phone = v_phone;
    if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
    if by_phone is not null and by_gst is not null and by_phone <> by_gst then raise exception 'saakh:conflict'; end if;
    v_pid := coalesce(by_phone, by_gst);
  end if;

  if v_pid is null then
    begin
      insert into public.people (phone, name, gst, aadhaar_last4, added_by_firm)
      values (v_phone, v_name, v_gst, v_a4, u.firm_id) returning id into v_pid;
    exception when unique_violation then
      -- Another firm saved the same person a moment ago: join that record.
      select id into v_pid from public.people where phone = v_phone;
      if v_pid is null then raise exception 'saakh:conflict'; end if;
    end;
  else
    if (select hidden from public.people where id = v_pid)
       or exists (select 1 from public.locks where person_id = v_pid and firm_id = u.firm_id and admin_hidden) then
      raise exception 'saakh:record_on_hold';
    end if;
    if p_person_id is null and not private.is_listed(v_pid) then
      -- Leftover of a mistaken entry: the record takes the new details.
      update public.people set phone = v_phone, name = v_name, gst = v_gst, aadhaar_last4 = v_a4,
        added_by_firm = u.firm_id where id = v_pid;
    end if;
  end if;

  if exists (select 1 from public.locks where firm_id = u.firm_id and person_id = v_pid and is_locked) then
    raise exception 'saakh:already_locked';
  end if;
  insert into public.locks (firm_id, person_id, is_locked, note, locked_at)
  values (u.firm_id, v_pid, true, v_note, now())
  on conflict (firm_id, person_id) do update
    set is_locked = true, note = excluded.note, locked_at = now(),
        unlock_reason = null, unlocked_at = null, hidden = false;
  insert into public.lock_history (firm_id, person_id, event, by_user) values (u.firm_id, v_pid, 'locked', u.id);
  return v_pid;
end $$;

create or replace function public.my_locks(p_query text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member(); q text := nullif(btrim(coalesce(p_query, '')), '');
  d text := regexp_replace(coalesce(p_query, ''), '\D', '', 'g');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'phone', p.phone, 'lock_count', private.active_lock_count(p.id),
      'locked_at', l.locked_at, 'on_hold', l.admin_hidden or p.hidden) order by l.locked_at desc)
    from public.locks l join public.people p on p.id = l.person_id
    where l.firm_id = u.firm_id and l.is_locked
      and (q is null or p.name ilike '%' || private.like_escape(q) || '%'
           or (d <> '' and p.phone like '%' || d || '%'))), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- Staff
-------------------------------------------------------------------------------

-- A new code replaces the firm's earlier unused codes.
create or replace function public.create_staff_code() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_code text; v_exp timestamptz := now() + interval '10 minutes';
begin
  if (select count(*) from public.app_users where firm_id = u.firm_id and kind = 'staff') >= 5 then
    raise exception 'saakh:staff_full';
  end if;
  delete from public.staff_codes where firm_id = u.firm_id and used_at is null;
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.staff_codes where code = v_code and used_at is null and expires_at > now());
  end loop;
  insert into public.staff_codes (firm_id, code, created_by, expires_at) values (u.firm_id, v_code, u.id, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

-- Only the master sees the staff list.
create or replace function public.list_staff() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'joined_at', created_at) order by created_at), '[]'::jsonb)
  from public.app_users where firm_id = (private.member(true)).firm_id and kind = 'staff'
$$;

-------------------------------------------------------------------------------
-- Admin
-------------------------------------------------------------------------------

create or replace function public.admin_set_firm_status(p_firm_id uuid, p_status public.firm_status,
  p_reason text default null, p_paid_until date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_people uuid[];
begin
  perform private.admin();
  if p_status = 'waiting' then raise exception 'saakh:invalid_status'; end if;
  if not exists (select 1 from public.firms where id = p_firm_id) then raise exception 'saakh:not_found'; end if;

  if p_status = 'removed' then
    -- Erase the firm, its logins, its locks, and anyone no other firm has on record.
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
  update public.firms
    set status = p_status,
        reject_reason = case when p_status = 'rejected' then left(btrim(p_reason), 300) else null end,
        paid_until = coalesce(p_paid_until, paid_until)
    where id = p_firm_id;
  perform private.log_admin('firm_' || p_status::text, p_firm_id::text, p_reason);
end $$;

create or replace function public.admin_find_people(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := btrim(coalesce(p_query, '')); d text := private.norm_phone(p_query);
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone,
      'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4, 'hidden', p.hidden,
      'lock_count', private.active_lock_count(p.id),
      'locks', coalesce((select jsonb_agg(jsonb_build_object('firm_id', f.id, 'firm', f.name,
          'is_locked', l.is_locked, 'hidden', l.hidden, 'admin_hidden', l.admin_hidden,
          'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
          from public.locks l join public.firms f on f.id = l.firm_id where l.person_id = p.id), '[]'::jsonb)) order by p.name)
    from (select * from public.people p
          where p.phone = d or p.gst = upper(q)
             or (char_length(q) >= 3 and p.name ilike '%' || private.like_escape(q) || '%')
          limit 50) p), '[]'::jsonb);
end $$;

create or replace function public.admin_update_person(p_person_id uuid, p_name text, p_phone text,
  p_gst text default null, p_aadhaar_last4 text default null, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  begin
    update public.people set name = private.valid_name(p_name), phone = private.valid_phone(p_phone),
      gst = private.valid_gst(p_gst), aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4)
      where id = p_person_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_corrected', p_person_id::text, p_reason);
end $$;

-- Put one firm's lock on hold, or lift the hold.
drop function public.admin_hide_lock(uuid, uuid, text);
create function public.admin_hide_lock(p_firm_id uuid, p_person_id uuid, p_hidden boolean default true,
  p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  update public.locks set admin_hidden = p_hidden where firm_id = p_firm_id and person_id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin(case when p_hidden then 'lock_hidden' else 'lock_unhidden' end,
                            p_firm_id::text || '/' || p_person_id::text, p_reason);
end $$;

-- Each setting only takes the kind of value it expects.
create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := p_value #>> '{}';
begin
  perform private.admin();
  if not exists (select 1 from public.settings where key = p_key) then raise exception 'saakh:not_found'; end if;
  if p_key in ('page_open_limit_per_hour', 'typed_search_limit_per_hour', 'membership_price_inr', 'terms_version') then
    if jsonb_typeof(p_value) <> 'number' or v !~ '^[1-9][0-9]{0,8}$' then raise exception 'saakh:invalid_setting'; end if;
  elsif p_key = 'support_contacts' then
    if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 10 then raise exception 'saakh:invalid_setting'; end if;
  elsif jsonb_typeof(p_value) <> 'string' or char_length(v) > 500
     or (p_key = 'app_download_url' and v <> '' and v !~ '^https://') then
    raise exception 'saakh:invalid_setting';
  end if;
  update public.settings set value = p_value where key = p_key;
  perform private.log_admin('setting_changed', p_key, null);
end $$;

create function public.admin_get_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return (select jsonb_object_agg(key, value) from public.settings);
end $$;

create function public.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return (select jsonb_object_agg(s, (select count(*) from public.firms f where f.status = s::public.firm_status))
          from unnest(array['waiting', 'active', 'payment_due', 'unpaid', 'rejected']) s)
      || jsonb_build_object(
        'people', (select count(*) from public.people p where not p.hidden and private.is_listed(p.id)),
        'active_locks', (select count(*) from public.locks where is_locked and not hidden and not admin_hidden));
end $$;

-- What the Health screen shows. Failed sign-ins are not in the database; see Supabase's Auth logs.
create function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_typed int := private.setting_int('typed_search_limit_per_hour');
  v_pages int := private.setting_int('page_open_limit_per_hour');
begin
  perform private.admin();
  return jsonb_build_object(
    'searches_24h', (select count(*) from public.search_log where at > now() - interval '24 hours'),
    'pages_24h', (select count(*) from public.person_views where at > now() - interval '24 hours'),
    'failed_codes_24h', (select count(*) from public.join_attempts where at > now() - interval '24 hours'),
    'admin_actions_24h', (select count(*) from public.admin_log where at > now() - interval '24 hours'),
    'at_limit', coalesce((select jsonb_agg(x) from (
        select u.name, f.name as firm, c.searches, c.pages
        from (select user_id, coalesce(s.n, 0) as searches, coalesce(v.n, 0) as pages
              from (select user_id, count(*) as n from public.search_log where at > now() - interval '1 hour' group by 1) s
              full join (select user_id, count(*) as n from public.person_views where at > now() - interval '1 hour' group by 1) v
              using (user_id)) c
        join public.app_users u on u.id = c.user_id left join public.firms f on f.id = u.firm_id
        where c.searches >= v_typed or c.pages >= v_pages) x), '[]'::jsonb),
    'top_searchers', coalesce((select jsonb_agg(x) from (
        select u.name, f.name as firm, count(*) as searches
        from public.search_log s join public.app_users u on u.id = s.user_id left join public.firms f on f.id = u.firm_id
        where s.at > now() - interval '24 hours' group by u.name, f.name order by count(*) desc limit 10) x), '[]'::jsonb),
    'new_staff', coalesce((select jsonb_agg(x) from (
        select u.name, f.name as firm, u.created_at as at
        from public.app_users u join public.firms f on f.id = u.firm_id
        where u.kind = 'staff' and u.created_at > now() - interval '7 days'
        order by u.created_at desc limit 20) x), '[]'::jsonb));
end $$;

-------------------------------------------------------------------------------
-- Daily clean-up: also removes anonymous sign-ins that never joined a firm.
-------------------------------------------------------------------------------

create or replace function private.daily_maintenance() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.search_log where at < now() - interval '1 month';
  delete from public.person_views where at < now() - interval '2 days';
  delete from public.join_attempts where at < now() - interval '1 day';
  delete from public.staff_codes where expires_at < now() - interval '1 day';
  delete from auth.users a where a.is_anonymous and a.created_at < now() - interval '1 day'
    and not exists (select 1 from public.app_users u where u.id = a.id);
  -- Payment due 15 days before the paid-until date. "Unpaid" is only ever set by the admin.
  update public.firms set status = 'payment_due'
    where status = 'active' and paid_until is not null and paid_until <= current_date + 15;
  -- People with no active lock and no activity for 3 years are erased.
  delete from public.people p
    where not exists (select 1 from public.locks l where l.person_id = p.id and l.is_locked)
      and greatest(p.created_at, coalesce((select max(h.at) from public.lock_history h where h.person_id = p.id), p.created_at))
          < now() - interval '3 years';
end $$;

-------------------------------------------------------------------------------
-- Photos: the admin may delete a removed firm's photo.
-------------------------------------------------------------------------------

create policy "firm photos: admin deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'firm-photos' and private.is_admin());

-------------------------------------------------------------------------------
-- Close everything again, then open only what is meant to be called.
-------------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema private from public, anon;
grant execute on function public.get_public_settings() to anon;
grant execute on function public.admin_dashboard(), public.admin_health(), public.admin_get_settings(),
  public.admin_hide_lock(uuid, uuid, boolean, text) to authenticated;
grant execute on function private.is_admin() to authenticated;
