-- Saakh functions: the only way in. Every function checks who is calling.
-- Errors are raised as 'saakh:<code>'; app/lib/api.dart turns them into plain messages.

-------------------------------------------------------------------------------
-- Helpers (private schema, not reachable by the apps)
-------------------------------------------------------------------------------

create function private.setting_int(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select (value #>> '{}')::int from public.settings where key = p_key
$$;

create function private.norm_phone(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 12 and left(d, 2) = '91' then d := right(d, 10); end if;
  if length(d) = 11 and left(d, 1) = '0' then d := right(d, 10); end if;
  return d;
end $$;

create function private.valid_phone(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := private.norm_phone(p);
begin
  if d !~ '^[6-9][0-9]{9}$' then raise exception 'saakh:invalid_phone'; end if;
  return d;
end $$;

create function private.valid_gst(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare g text := nullif(upper(regexp_replace(coalesce(p, ''), '\s', '', 'g')), '');
begin
  if g is not null and g !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'saakh:invalid_gst';
  end if;
  return g;
end $$;

create function private.valid_aadhaar4(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare a text := nullif(regexp_replace(coalesce(p, ''), '\s', '', 'g'), '');
begin
  -- Only the last 4 digits are ever accepted; a full Aadhaar number is refused.
  if a is not null and a !~ '^[0-9]{4}$' then raise exception 'saakh:aadhaar_last4_only'; end if;
  return a;
end $$;

create function private.valid_name(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'));
begin
  if char_length(n) not between 2 and 100 then raise exception 'saakh:invalid_name'; end if;
  return n;
end $$;

create function private.valid_note(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := nullif(btrim(coalesce(p, '')), '');
begin
  if char_length(n) > 300 then raise exception 'saakh:note_too_long'; end if;
  return n;
end $$;

-- The calling firm member. Raises unless the caller belongs to a firm that may use the app.
create function private.member(p_need_master boolean default false) returns public.app_users
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users; s public.firm_status;
begin
  select * into u from public.app_users where id = auth.uid();
  if not found or u.kind = 'admin' then raise exception 'saakh:not_member'; end if;
  select status into s from public.firms where id = u.firm_id;
  if s not in ('active', 'payment_due') then raise exception 'saakh:firm_inactive'; end if;
  if p_need_master and u.kind <> 'master' then raise exception 'saakh:master_only'; end if;
  return u;
end $$;

create function private.admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_users where id = auth.uid() and kind = 'admin') then
    raise exception 'saakh:admin_only';
  end if;
  return auth.uid();
end $$;

create function private.log_admin(p_action text, p_target text, p_reason text) returns void
language sql security definer set search_path = '' as $$
  insert into public.admin_log (admin_id, action, target, reason) values (auth.uid(), p_action, p_target, p_reason)
$$;

create function private.active_lock_count(p_person uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.locks where person_id = p_person and is_locked and not hidden
$$;

create function private.person_summary(p_person uuid, p_firm uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4,
    'lock_count', private.active_lock_count(p.id),
    'locked_by_me', exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = p_firm and l.is_locked),
    'locked_by', coalesce((select jsonb_agg(jsonb_build_object('firm', f.name, 'location', f.location))
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden), '[]'::jsonb))
  from public.people p where p.id = p_person
$$;

create function private.like_escape(p text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_')
$$;

-------------------------------------------------------------------------------
-- Session and settings
-------------------------------------------------------------------------------

create function public.get_public_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(key, value) from public.settings
  where key in ('support_contacts', 'terms_version', 'membership_price_inr', 'payment_whatsapp',
                'payment_message', 'app_latest_version', 'app_download_url')
$$;

-- Who am I? Used by the router. Null when the login has no Saakh account yet.
create function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', u.id, 'name', u.name, 'kind', u.kind, 'email', u.email,
    'firm', case when f.id is null then null else jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'reject_reason', f.reject_reason, 'paid_until', f.paid_until,
      'photo_path', f.photo_path, 'created_at', f.created_at) end)
  from public.app_users u left join public.firms f on f.id = u.firm_id
  where u.id = auth.uid()
$$;

-------------------------------------------------------------------------------
-- Registration and staff
-------------------------------------------------------------------------------

-- Called after sign-up and the email code. Creates a waiting firm with the caller as master.
create function public.register_firm(p_firm_name text, p_owner_name text, p_phone text,
  p_location text, p_terms_version int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_email text; v_confirmed timestamptz; v_anon boolean; v_firm uuid;
begin
  select email, email_confirmed_at, is_anonymous into v_email, v_confirmed, v_anon
    from auth.users where id = v_uid;
  if v_uid is null or v_anon or v_confirmed is null then raise exception 'saakh:email_not_confirmed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if p_terms_version is distinct from private.setting_int('terms_version') then raise exception 'saakh:terms_outdated'; end if;
  begin
    insert into public.firms (name, owner_name, location, phone, terms_version)
    values (private.valid_name(p_firm_name), private.valid_name(p_owner_name),
            private.valid_name(p_location), private.valid_phone(p_phone), p_terms_version)
    returning id into v_firm;
  exception when unique_violation then
    -- Never reveal that the phone is already registered.
    raise exception 'saakh:register_failed';
  end;
  insert into public.app_users (id, name, email, firm_id, kind)
  values (v_uid, private.valid_name(p_owner_name), v_email, v_firm, 'master');
  return v_firm;
end $$;

-- Master creates a one-time code (also shown as QR). Works for 10 minutes.
create function public.create_staff_code() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_code text; v_exp timestamptz := now() + interval '10 minutes';
begin
  if (select count(*) from public.app_users where firm_id = u.firm_id and kind = 'staff') >= 5 then
    raise exception 'saakh:staff_full';
  end if;
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.staff_codes where code = v_code and used_at is null and expires_at > now());
  end loop;
  insert into public.staff_codes (firm_id, code, created_by, expires_at) values (u.firm_id, v_code, u.id, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

-- Staff joins with an anonymous sign-in plus the code. Returns a status instead of raising,
-- so failed attempts are recorded (a raise would roll the record back).
create function public.join_as_staff(p_code text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_anon boolean; c public.staff_codes; s public.firm_status;
begin
  select is_anonymous into v_anon from auth.users where id = v_uid;
  if v_uid is null or not coalesce(v_anon, false) then raise exception 'saakh:not_allowed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if (select count(*) from public.join_attempts where user_id = v_uid and at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.join_attempts where at > now() - interval '10 minutes') >= 300 then
    return 'too_many_attempts';
  end if;
  select * into c from public.staff_codes
    where code = p_code and used_at is null and expires_at > now() for update;
  if not found then
    insert into public.join_attempts (user_id) values (v_uid);
    return 'bad_code';
  end if;
  select status into s from public.firms where id = c.firm_id;
  if s not in ('active', 'payment_due') then return 'firm_inactive'; end if;
  if (select count(*) from public.app_users where firm_id = c.firm_id and kind = 'staff') >= 5 then return 'staff_full'; end if;
  insert into public.app_users (id, name, firm_id, kind) values (v_uid, private.valid_name(p_name), c.firm_id, 'staff');
  update public.staff_codes set used_at = now(), used_by = v_uid where id = c.id;
  return 'ok';
end $$;

create function public.list_staff() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'joined_at', created_at) order by created_at), '[]'::jsonb)
  from public.app_users where firm_id = (private.member()).firm_id and kind = 'staff'
$$;

create function public.remove_staff(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  if not exists (select 1 from public.app_users where id = p_user_id and firm_id = u.firm_id and kind = 'staff') then
    raise exception 'saakh:not_found';
  end if;
  delete from auth.users where id = p_user_id;  -- cascades to app_users; the device is signed out
end $$;

create function public.update_firm_photo(p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  if p_path !~ ('^' || u.firm_id::text || '/[A-Za-z0-9_-]+\.jpg$') then raise exception 'saakh:invalid_photo_path'; end if;
  update public.firms set photo_path = p_path where id = u.firm_id;
end $$;

-------------------------------------------------------------------------------
-- Search and the person page
-------------------------------------------------------------------------------

-- Live search: phone (complete), GST (complete) or name (3+ letters). At most 20 results.
create function public.search_people(p_query text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(); q text := btrim(coalesce(p_query, ''));
  d text := regexp_replace(q, '[\s+()-]', '', 'g'); v_res jsonb; v_n int;
begin
  if (select count(*) from public.search_log where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('typed_search_limit_per_hour') then
    raise exception 'saakh:search_limit';
  end if;

  if d ~ '^[0-9]+$' then
    -- Incomplete numbers return nothing and are not logged.
    if private.norm_phone(d) !~ '^[6-9][0-9]{9}$' then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(private.person_summary(p.id, u.firm_id)), '[]'::jsonb) into v_res
      from public.people p where p.phone = private.norm_phone(d) and not p.hidden;
  elsif upper(d) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    select coalesce(jsonb_agg(private.person_summary(p.id, u.firm_id)), '[]'::jsonb) into v_res
      from public.people p where p.gst = upper(d) and not p.hidden;
  elsif char_length(regexp_replace(q, '[^[:alpha:]]', '', 'g')) >= 3 then
    select coalesce(jsonb_agg(private.person_summary(x.id, u.firm_id)), '[]'::jsonb) into v_res
      from (select p.id from public.people p
            where not p.hidden and p.name ilike '%' || private.like_escape(q) || '%'
            order by extensions.similarity(p.name, q) desc, p.name limit 20) x;
  else
    return '[]'::jsonb;
  end if;

  v_n := jsonb_array_length(v_res);
  insert into public.search_log (user_id, firm_id, query, results) values (u.id, u.firm_id, q, v_n);
  return v_res;
end $$;

-- Opening a page counts toward the hourly limit.
create function public.open_person(p_person_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(); p public.people;
begin
  if (select count(*) from public.person_views where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('page_open_limit_per_hour') then
    raise exception 'saakh:page_limit';
  end if;
  select * into p from public.people where id = p_person_id and not hidden;
  if not found then raise exception 'saakh:not_found'; end if;
  insert into public.person_views (user_id, person_id) values (u.id, p.id);

  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst,
      'aadhaar_last4', p.aadhaar_last4,
      'can_edit_name', p.added_by_firm = u.firm_id
        and not exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id <> u.firm_id)),
    'lock_count', private.active_lock_count(p.id),
    'lookups_this_month', (select count(*) from public.lookup_log
        where person_id = p.id and month = date_trunc('month', now())::date),
    'my_lock', (select jsonb_build_object('note', l.note, 'locked_at', l.locked_at)
        from public.locks l where l.person_id = p.id and l.firm_id = u.firm_id and l.is_locked),
    'other_locks', coalesce((select jsonb_agg(jsonb_build_object(
        'firm_id', f.id, 'firm', f.name, 'location', f.location, 'phone', f.phone,
        'photo_path', f.photo_path, 'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden and l.firm_id <> u.firm_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'event', h.event, 'reason', h.reason, 'at', h.at, 'firm', f.name, 'location', f.location) order by h.at desc)
        from (select * from public.lock_history hh where hh.person_id = p.id
              and not exists (select 1 from public.locks l where l.firm_id = hh.firm_id
                              and l.person_id = hh.person_id and l.hidden)
              order by hh.at desc limit 50) h
        join public.firms f on f.id = h.firm_id), '[]'::jsonb));
end $$;

-- Called by the app after the page has been open for 5 seconds. Once per firm per month.
create function public.record_lookup(p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member();
begin
  insert into public.lookup_log (firm_id, person_id, month)
  values (u.firm_id, p_person_id, date_trunc('month', now())::date)
  on conflict do nothing;
end $$;

-------------------------------------------------------------------------------
-- Locking
-------------------------------------------------------------------------------

-- Before saving: is this person already on Saakh?
-- match = 'phone' | 'gst' | 'possible' | 'none' | 'conflict'
create function public.check_person(p_phone text, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  by_phone uuid; by_gst uuid; v_possible uuid;
begin
  select id into by_phone from public.people where phone = v_phone;
  if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
  if by_phone is not null and by_gst is not null and by_phone <> by_gst then
    return jsonb_build_object('match', 'conflict');
  end if;
  if by_phone is not null then
    return jsonb_build_object('match', 'phone', 'person', private.person_summary(by_phone, u.firm_id));
  end if;
  if by_gst is not null then
    return jsonb_build_object('match', 'gst', 'person', private.person_summary(by_gst, u.firm_id));
  end if;
  if v_a4 is not null then
    select id into v_possible from public.people
      where aadhaar_last4 = v_a4 and not hidden and extensions.similarity(name, v_name) > 0.4
      order by extensions.similarity(name, v_name) desc limit 1;
    if v_possible is not null then
      return jsonb_build_object('match', 'possible', 'person', private.person_summary(v_possible, u.firm_id));
    end if;
  end if;
  return jsonb_build_object('match', 'none');
end $$;

-- Lock a person. Pass p_person_id only after the owner confirmed a 'possible' match.
-- Otherwise the server finds the person by phone or GST, or creates them.
create function public.lock_person(p_phone text, p_name text, p_gst text default null,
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
    if v_pid is null then
      insert into public.people (phone, name, gst, aadhaar_last4, added_by_firm)
      values (v_phone, v_name, v_gst, v_a4, u.firm_id) returning id into v_pid;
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

create function public.unlock_person(p_person_id uuid, p_reason public.unlock_reason default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  update public.locks
    set is_locked = false, unlock_reason = p_reason, unlocked_at = now(),
        hidden = (p_reason = 'added_by_mistake')  -- a mistaken lock is no longer shown to anyone
    where firm_id = u.firm_id and person_id = p_person_id and is_locked;
  if not found then raise exception 'saakh:not_locked'; end if;
  insert into public.lock_history (firm_id, person_id, event, reason, by_user)
  values (u.firm_id, p_person_id, 'unlocked', p_reason, u.id);
end $$;

create function public.my_locks(p_query text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member(); q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'phone', p.phone, 'lock_count', private.active_lock_count(p.id),
      'locked_at', l.locked_at) order by l.locked_at desc)
    from public.locks l join public.people p on p.id = l.person_id
    where l.firm_id = u.firm_id and l.is_locked
      and (q is null or p.name ilike '%' || private.like_escape(q) || '%'
           or p.phone like '%' || private.like_escape(regexp_replace(q, '\D', '', 'g')) || '%'
              and regexp_replace(q, '\D', '', 'g') <> '')), '[]'::jsonb);
end $$;

-- The adding firm may fix the name until another firm locks the person.
create function public.update_person_name(p_person_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  update public.people set name = private.valid_name(p_name)
    where id = p_person_id and added_by_firm = u.firm_id
      and not exists (select 1 from public.locks l where l.person_id = p_person_id and l.firm_id <> u.firm_id);
  if not found then raise exception 'saakh:not_allowed'; end if;
end $$;

-------------------------------------------------------------------------------
-- Admin
-------------------------------------------------------------------------------

create function public.admin_list_firms(p_status public.firm_status default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'paid_until', f.paid_until, 'created_at', f.created_at,
      'email', (select email from public.app_users where firm_id = f.id and kind = 'master' limit 1),
      'staff', (select count(*) from public.app_users where firm_id = f.id and kind = 'staff'),
      'active_locks', (select count(*) from public.locks where firm_id = f.id and is_locked)) order by f.created_at desc)
    from public.firms f where p_status is null or f.status = p_status), '[]'::jsonb);
end $$;

-- Approve, reject, payment due, unpaid, reactivate or remove a firm.
create function public.admin_set_firm_status(p_firm_id uuid, p_status public.firm_status,
  p_reason text default null, p_paid_until date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_people uuid[];
begin
  perform private.admin();
  if not exists (select 1 from public.firms where id = p_firm_id) then raise exception 'saakh:not_found'; end if;

  if p_status = 'removed' then
    -- Erase the firm, its logins, its locks, and anyone no other firm has locked.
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
        reject_reason = case when p_status = 'rejected' then btrim(p_reason) else null end,
        paid_until = coalesce(p_paid_until, paid_until)
    where id = p_firm_id;
  perform private.log_admin('firm_' || p_status::text, p_firm_id::text, p_reason);
end $$;

create function public.admin_find_people(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := btrim(coalesce(p_query, '')); d text := private.norm_phone(p_query);
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone,
      'gst', p.gst, 'aadhaar_last4', p.aadhaar_last4, 'hidden', p.hidden,
      'lock_count', private.active_lock_count(p.id)))
    from (select * from public.people p
          where p.phone = d or p.gst = upper(q) or (char_length(q) >= 3 and p.name ilike '%' || private.like_escape(q) || '%')
          limit 50) p), '[]'::jsonb);
end $$;

create function public.admin_update_person(p_person_id uuid, p_name text, p_phone text,
  p_gst text default null, p_aadhaar_last4 text default null, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  update public.people set name = private.valid_name(p_name), phone = private.valid_phone(p_phone),
    gst = private.valid_gst(p_gst), aadhaar_last4 = private.valid_aadhaar4(p_aadhaar_last4)
    where id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_corrected', p_person_id::text, p_reason);
end $$;

create function public.admin_hide_person(p_person_id uuid, p_hidden boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  update public.people set hidden = p_hidden where id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin(case when p_hidden then 'person_hidden' else 'person_unhidden' end, p_person_id::text, p_reason);
end $$;

-- Hide one firm's lock, e.g. when the person withdraws consent from that firm.
create function public.admin_hide_lock(p_firm_id uuid, p_person_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  update public.locks set hidden = true where firm_id = p_firm_id and person_id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('lock_hidden', p_firm_id::text || '/' || p_person_id::text, p_reason);
end $$;

-- Erase a person completely. The log keeps no personal details.
create function public.admin_erase_person(p_person_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  delete from public.people where id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_erased', null, p_reason);
end $$;

create function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin();
  update public.settings set value = p_value where key = p_key;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('setting_changed', p_key, p_value::text);
end $$;

create function public.admin_log_entries(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc)
    from (select * from public.admin_log order by at desc limit least(p_limit, 500)) a), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- Daily clean-up (scheduled in 20261112000003_jobs_storage.sql)
-------------------------------------------------------------------------------

create function private.daily_maintenance() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.search_log where at < now() - interval '1 month';
  delete from public.person_views where at < now() - interval '2 days';
  delete from public.join_attempts where at < now() - interval '1 day';
  delete from public.staff_codes where expires_at < now() - interval '1 day';
  -- Payment due 15 days before the paid-until date.
  update public.firms set status = 'payment_due'
    where status = 'active' and paid_until is not null and paid_until <= current_date + 15;
  -- People with no active lock and no activity for 3 years are erased.
  delete from public.people p
    where not exists (select 1 from public.locks l where l.person_id = p.id and l.is_locked)
      and greatest(p.created_at, coalesce((select max(h.at) from public.lock_history h where h.person_id = p.id), p.created_at))
          < now() - interval '3 years';
end $$;

-------------------------------------------------------------------------------
-- Who may call what
-------------------------------------------------------------------------------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.get_public_settings() to anon, authenticated;
grant execute on function
  public.me(),
  public.register_firm(text, text, text, text, int),
  public.create_staff_code(),
  public.join_as_staff(text, text),
  public.list_staff(),
  public.remove_staff(uuid),
  public.update_firm_photo(text),
  public.search_people(text),
  public.open_person(uuid),
  public.record_lookup(uuid),
  public.check_person(text, text, text, text),
  public.lock_person(text, text, text, text, text, uuid),
  public.unlock_person(uuid, public.unlock_reason),
  public.my_locks(text),
  public.update_person_name(uuid, text),
  public.admin_list_firms(public.firm_status),
  public.admin_set_firm_status(uuid, public.firm_status, text, date),
  public.admin_find_people(text),
  public.admin_update_person(uuid, text, text, text, text, text),
  public.admin_hide_person(uuid, boolean, text),
  public.admin_hide_lock(uuid, uuid, text),
  public.admin_erase_person(uuid, text),
  public.admin_set_setting(text, jsonb),
  public.admin_log_entries(int)
to authenticated;

-- New functions are closed by default; each must be granted on purpose.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
