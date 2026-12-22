-- Security check of 2026-12-22, section A of docs/deploy.md (the owner's yes on 2026-12-22): items 2, 3, 4, 6, 8 and 9.
-- Applied on the test project first.

-------------------------------------------------------------------------------
-- A-2. A lost or stolen phone can be signed out ("Sign out other devices", or the admin ends someone's sessions).
--      Every call checks that its sign-in still exists, so an ended session stops at once, not when its token
--      runs out an hour later. Supabase puts a session id in every token it gives a person; a token without one
--      is never a person's (the database tests use those).
-------------------------------------------------------------------------------
create or replace function private.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'session_id', '') = ''
      or exists (select 1 from auth.sessions where id = (auth.jwt() ->> 'session_id')::uuid)
$$;
revoke execute on function private.session_ok() from public, anon, authenticated;

create or replace function private.member(p_need_master boolean default false) returns public.app_users
language plpgsql stable security definer set search_path = '' as $function$
declare u public.app_users; f public.firms;
begin
  if not private.session_ok() then raise exception 'saakh:not_member'; end if;
  select * into u from public.app_users where id = auth.uid();
  if not found or u.kind = 'admin' then raise exception 'saakh:not_member'; end if;
  select * into f from public.firms where id = u.firm_id;
  if f.status = 'unpaid' or (f.status in ('active', 'payment_due') and (f.paid_until is null or f.paid_until < private.today())) then
    raise exception 'saakh:subscription_ended';
  end if;
  if f.status not in ('active', 'payment_due') then raise exception 'saakh:firm_inactive'; end if;
  if p_need_master and u.kind <> 'master' then raise exception 'saakh:master_only'; end if;
  return u;
end $function$;

-- An ended session answers "not a member", so the website reads me() again and sends the phone to sign in.
create or replace function private.admin() returns uuid
language plpgsql stable security definer set search_path = '' as $function$
begin
  if not private.session_ok() then raise exception 'saakh:not_member'; end if;
  if not exists (select 1 from public.app_users where id = auth.uid() and kind = 'admin') then
    raise exception 'saakh:admin_only';
  end if;
  return auth.uid();
end $function$;

create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $function$
  select jsonb_build_object(
    'user_id', u.id, 'name', u.name, 'kind', u.kind, 'email', u.email, 'phone', u.phone,
    'firm', case when f.id is null then null else jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'reject_reason', f.reject_reason, 'paid_until', f.paid_until,
      'pause_reason', f.pause_reason, 'pause_for_payment', f.pause_for_payment,
      'days_left', f.paid_until - private.today(), 'usable', private.usable(f.id), 'created_at', f.created_at) end)
  from public.app_users u left join public.firms f on f.id = u.firm_id
  where u.id = auth.uid() and private.session_ok()
$function$;

-- Photos follow the same rule.
create or replace function private.photo_reader(p_name text) returns boolean
language sql stable security definer set search_path = '' as $function$
  select private.session_ok() and (exists (
      select 1 from public.app_users u
      where u.id = auth.uid() and (u.kind = 'admin' or (private.usable(u.firm_id) and exists (
        select 1 from public.people p
        where p.photo_path = p_name and not p.hidden
          and (private.is_listed(p.id) or exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = u.firm_id))))))
    or (private.photo_writer(p_name) and not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'person-photos' and o.name = p_name and o.owner_id is not null and o.owner_id <> auth.uid()::text)))
$function$;

-- The admin signs an owner or staff member out of every phone and computer. They can sign in again
-- (Google, or a PIN with their owner's approval). The admin ends their own other sessions from their own page.
create or replace function public.admin_end_sessions(p_user_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.app_users;
begin
  perform private.admin();
  select * into v from public.app_users where id = p_user_id;
  if v.id is null then raise exception 'saakh:not_found'; end if;
  if v.kind = 'admin' then raise exception 'saakh:not_allowed'; end if;
  delete from auth.sessions where user_id = p_user_id;  -- their refresh tokens go with them
  perform private.log_admin('sessions_ended', v.firm_id::text,
    v.name || coalesce(': ' || nullif(left(btrim(p_reason), 300), ''), ''));
end $$;
revoke execute on function public.admin_end_sessions(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_end_sessions(uuid, text) to authenticated;

-------------------------------------------------------------------------------
-- A-3. Searches count per lathi, not per login (so rotating staff logins gives no more), about 300 an hour.
-------------------------------------------------------------------------------
create index if not exists search_log_firm_id_at_idx on public.search_log (firm_id, at desc);
update public.settings set value = '300'::jsonb where key = 'typed_search_limit_per_hour';

create or replace function public.search_people(p_query text) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(); q text := btrim(coalesce(p_query, ''));
  d text := regexp_replace(q, '[\s+()-]', '', 'g'); v_ids uuid[]; v_res jsonb;
begin
  if (select count(*) from public.search_log where firm_id = u.firm_id and at > now() - interval '1 hour')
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

create or replace function public.check_person(p_phone text, p_name text, p_gst text default null, p_aadhaar_last4 text default null,
  p_bank_account text default null) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  v_bank text := private.bank_fingerprint(p_bank_account);
  by_phone uuid; by_gst uuid; by_bank uuid; v_match uuid; v_possible uuid; v_res jsonb;
begin
  if (select count(*) from public.search_log where firm_id = u.firm_id and at > now() - interval '1 hour')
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
    v_res := jsonb_build_object('match', 'none');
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

-------------------------------------------------------------------------------
-- A-4. New locks: at most 30 an hour per lathi, so a stolen owner login can't lock thousands of numbers.
--      Only locks that were made count (a refused try doesn't).
-------------------------------------------------------------------------------
insert into public.settings (key, value) values ('lock_limit_per_hour', '30'::jsonb) on conflict (key) do nothing;
create index if not exists lock_history_firm_id_at_idx on public.lock_history (firm_id, at desc);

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
  if (select count(*) from public.lock_history where firm_id = u.firm_id and event = 'locked' and at > now() - interval '1 hour')
     >= private.setting_int('lock_limit_per_hour') then
    raise exception 'saakh:lock_limit';
  end if;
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
    if p_person_id is null and not private.is_listed(v_pid) then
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

create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $function$
declare v text := p_value #>> '{}';
begin
  perform private.admin();
  if not exists (select 1 from public.settings where key = p_key) then raise exception 'saakh:not_found'; end if;
  if p_value is null then raise exception 'saakh:invalid_setting'; end if;
  if p_key in ('page_open_limit_per_hour', 'typed_search_limit_per_hour', 'lock_limit_per_hour', 'membership_price_inr', 'terms_version') then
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
-- A-6. Lock and unlock notes lose invisible and text-direction characters (as names already do), and control
--      characters other than a new line (a tab becomes a space). Removed quietly: nobody types them on purpose.
-------------------------------------------------------------------------------
create or replace function private.valid_note(p text) returns text
language plpgsql immutable set search_path = '' as $function$
declare n text := nullif(btrim(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\t', ' '),
    '[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'), '[\u0001-\u0008\u000B-\u001F\u007F]', '', 'g')), '');
begin
  if char_length(n) > 300 then raise exception 'saakh:note_too_long'; end if;
  return n;
end $function$;

-------------------------------------------------------------------------------
-- A-8. Staff phone approval: the waiting phone and the owner's Approve popup show the same 2-digit number, so the
--      owner can ask their staff which number they see before approving (someone else with the PIN shows another).
-------------------------------------------------------------------------------
alter table public.staff_requests add column if not exists match_code smallint not null
  default (10 + floor(random() * 90))::smallint check (match_code between 10 and 99);

create or replace function public.my_staff_request() returns jsonb
language sql stable security definer set search_path = '' as $function$
  select jsonb_build_object('state', case when r.expires_at > now() then 'waiting' else 'expired' end,
           'name', s.name, 'lathi', f.name, 'owner_name', f.owner_name, 'expires_at', r.expires_at, 'number', r.match_code)
  from public.staff_requests r
  join public.staff_pins s on s.id = r.staff_pin_id
  join public.firms f on f.id = s.firm_id
  where r.device_user = auth.uid()
$function$;

-- 'moves': this staff member already uses Saakh on another phone, which approving signs out.
create or replace function public.list_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare u public.app_users := private.member(true);
begin
  return coalesce((select jsonb_agg(x order by x ->> 'joined_at', x ->> 'name') from (
    select jsonb_build_object('kind', 'google', 'id', a.id, 'user_id', a.id, 'pin_id', null, 'name', a.name, 'phone', a.phone,
             'email', a.email, 'state', 'active', 'joined_at', a.created_at) as x
      from public.app_users a
      where a.firm_id = u.firm_id and a.kind = 'staff' and not exists (select 1 from public.staff_pins p where p.user_id = a.id)
    union all
    select jsonb_build_object('kind', 'pin', 'id', p.user_id, 'user_id', p.user_id, 'pin_id', p.id, 'name', p.name, 'phone', p.phone,
             'email', null,
             'state', case when r.expires_at > now() then 'waiting'
                           when p.locked_until > now() then 'locked'
                           when p.user_id is null then 'new' else 'active' end,
             'request_id', case when r.expires_at > now() then r.id end,
             'requested_at', case when r.expires_at > now() then r.created_at end,
             'number', case when r.expires_at > now() then r.match_code end,
             'moves', r.expires_at > now() and p.user_id is not null,
             'joined_at', p.created_at)
      from public.staff_pins p left join public.staff_requests r on r.staff_pin_id = p.id
      where p.firm_id = u.firm_id) t), '[]'::jsonb);
end $function$;

-------------------------------------------------------------------------------
-- A-9 (and A-3, A-4 on the admin's Problems page): the everyone-wide pauses after 300 wrong staff PINs or join
-- codes in 10 minutes, lathis at the hourly search limit, and lathis at the hourly lock limit.
-------------------------------------------------------------------------------
create or replace function public.admin_problems() returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare v_typed int := private.setting_int('typed_search_limit_per_hour');
  v_pages int := private.setting_int('page_open_limit_per_hour');
  v_locks int := private.setting_int('lock_limit_per_hour');
begin
  perform private.admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
      select max(j.at) as at, 'Wrong join code' as what,
             coalesce((select email from auth.users where id = j.user_id), 'Unknown') as who, null::text as firm, count(*)::int as times
        from public.join_attempts j
       where j.at > now() - interval '2 days'
       group by j.user_id
      union all
      select max(a.at), 'Wrong staff PIN', coalesce(max(s.name), 'Unknown mobile ' || a.phone), max(f.name), count(*)::int
        from public.staff_pin_attempts a
        left join public.staff_pins s on s.phone = a.phone
        left join public.firms f on f.id = s.firm_id
       where not a.ok and a.at > now() - interval '2 days'
       group by a.phone
      union all
      select max(w.at), 'Staff sign-in paused', 'Everyone', null::text, count(*)::int
        from (select at, count(*) over (order by at range between interval '10 minutes' preceding and current row) as n
                from public.staff_pin_attempts where not ok and at > now() - interval '2 days') w
       where w.n >= 300
      having count(*) > 0
      union all
      select max(w.at), 'Join codes paused', 'Everyone', null::text, count(*)::int
        from (select at, count(*) over (order by at range between interval '10 minutes' preceding and current row) as n
                from public.join_attempts where at > now() - interval '2 days') w
       where w.n >= 300
      having count(*) > 0
      union all
      select max(l.at), 'Hourly search limit reached', max(f.name), null::text, count(*)::int
        from (select firm_id, max(at) as at from public.search_log where at > now() - interval '2 days'
              group by firm_id, date_trunc('hour', at) having count(*) >= v_typed) l
        join public.firms f on f.id = l.firm_id
       group by l.firm_id
      union all
      select max(l.at), 'Hourly lock limit reached', max(f.name), null::text, count(*)::int
        from (select firm_id, max(at) as at from public.lock_history where event = 'locked' and at > now() - interval '2 days'
              group by firm_id, date_trunc('hour', at) having count(*) >= v_locks) l
        join public.firms f on f.id = l.firm_id
       group by l.firm_id
      union all
      select max(l.at), 'Hourly record limit reached', max(u.name), max(f.name), count(*)::int
        from (select user_id, max(at) as at from public.person_views where at > now() - interval '2 days'
              group by user_id, date_trunc('hour', at) having count(*) >= v_pages) l
        join public.app_users u on u.id = l.user_id left join public.firms f on f.id = u.firm_id
       group by l.user_id
    ) x), '[]'::jsonb);
end $function$;

-- The health numbers (not shown on any page yet) count searches per lathi too.
create or replace function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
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
        select u.name, f.name as firm, coalesce(s.n, 0) as searches, coalesce(v.n, 0) as pages
        from public.app_users u left join public.firms f on f.id = u.firm_id
        left join (select firm_id, count(*) as n from public.search_log where at > now() - interval '1 hour' group by 1) s on s.firm_id = u.firm_id
        left join (select user_id, count(*) as n from public.person_views where at > now() - interval '1 hour' group by 1) v on v.user_id = u.id
        where coalesce(s.n, 0) >= v_typed or coalesce(v.n, 0) >= v_pages) x), '[]'::jsonb),
    'top_searchers', coalesce((select jsonb_agg(x) from (
        select u.name, f.name as firm, count(*) as searches
        from public.search_log s join public.app_users u on u.id = s.user_id left join public.firms f on f.id = u.firm_id
        where s.at > now() - interval '24 hours' group by u.name, f.name order by count(*) desc limit 10) x), '[]'::jsonb),
    'new_staff', coalesce((select jsonb_agg(x) from (
        select u.name, f.name as firm, u.created_at as at
        from public.app_users u join public.firms f on f.id = u.firm_id
        where u.kind = 'staff' and u.created_at > now() - interval '7 days'
        order by u.created_at desc limit 20) x), '[]'::jsonb));
end $function$;
