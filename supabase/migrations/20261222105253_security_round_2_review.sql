-- Fixes from the independent review of the section A changes (2026-12-22). Applied on the test project first.

-------------------------------------------------------------------------------
-- 1. An ended sign-in answers "signed out" (not "no longer part of this lathi", which the admin saw too).
-------------------------------------------------------------------------------
create or replace function private.member(p_need_master boolean default false) returns public.app_users
language plpgsql stable security definer set search_path = '' as $function$
declare u public.app_users; f public.firms;
begin
  if not private.session_ok() then raise exception 'saakh:signed_out'; end if;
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

create or replace function private.admin() returns uuid
language plpgsql stable security definer set search_path = '' as $function$
begin
  if not private.session_ok() then raise exception 'saakh:signed_out'; end if;
  if not exists (select 1 from public.app_users where id = auth.uid() and kind = 'admin') then
    raise exception 'saakh:admin_only';
  end if;
  return auth.uid();
end $function$;

-------------------------------------------------------------------------------
-- 2. Photo uploads also need a sign-in that still exists (reads, replacing and deleting already did).
-------------------------------------------------------------------------------
create or replace function private.photo_writer(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $function$
begin
  if not private.session_ok() then return false; end if;
  if coalesce(p_name, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]+\.jpg$' then
    return false;
  end if;
  return private.can_set_photo(split_part(p_name, '/', 1)::uuid, auth.uid());
end $function$;

-------------------------------------------------------------------------------
-- 3. The check before "Lock a new person" counts the owner's own checks, so staff searches can't use up the
--    lathi's hour and stop the owner locking. A lathi has one owner, so more logins still give nothing.
--    (Searches stay one count per lathi.)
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
-- 4. Names and notes: more invisible characters go (soft hyphen, Arabic letter mark, Hangul fillers, line and
--    paragraph separators); notes also lose C1 control characters, and a note of only spaces and new lines is none.
-------------------------------------------------------------------------------
create or replace function private.clean_text(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p, ''),
    '[\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2069\u3164\uFEFF\uFFA0]', '', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function private.valid_note(p text) returns text
language plpgsql immutable set search_path = '' as $function$
declare n text := nullif(btrim(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\t', ' '),
    '[\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2069\u3164\uFEFF\uFFA0]', '', 'g'),
    '[\u0001-\u0008\u000B-\u001F\u007F-\u009F]', '', 'g'), E' \n'), '');
begin
  if char_length(n) > 300 then raise exception 'saakh:note_too_long'; end if;
  return n;
end $function$;

-------------------------------------------------------------------------------
-- 5. Staff sign-in: every try counts toward a phone's 5 in 10 minutes, right ones too, so someone with the PIN
--    can't keep asking again to change the 2-digit number or push the real phone's request aside.
-------------------------------------------------------------------------------
create or replace function public.staff_sign_in(p_phone text, p_pin text) returns text
language plpgsql security definer set search_path = '' as $function$
declare v_uid uuid := auth.uid(); v_anon boolean; v_phone text := left(private.norm_phone(p_phone), 20);
  s public.staff_pins; v_wrong int; v_fifth timestamptz;
begin
  select is_anonymous into v_anon from auth.users where id = v_uid;
  if v_uid is null or not coalesce(v_anon, false) then raise exception 'saakh:not_allowed'; end if;
  if exists (select 1 from public.app_users where id = v_uid) then raise exception 'saakh:already_registered'; end if;
  if (select count(*) from public.staff_pin_attempts where not ok and at > now() - interval '10 minutes') >= 300 then
    return 'busy';
  end if;
  if (select count(*) from public.staff_pin_attempts where device_user = v_uid and at > now() - interval '10 minutes') >= 5 then
    return 'too_many';
  end if;
  select * into s from public.staff_pins where phone = v_phone for update;
  if not found then
    insert into public.staff_pin_attempts (phone, device_user, ok) values (v_phone, v_uid, false);
    -- Answer as a real PIN would: locked for 30 minutes from the 5th wrong try, for good from the 10th
    -- (not counting tries made while it was locked).
    select at into v_fifth from public.staff_pin_attempts where phone = v_phone and not ok order by at, id offset 4 limit 1;
    if v_fifth is not null and v_fifth > now() - interval '30 minutes' then return 'locked'; end if;
    return case when (select count(*) from public.staff_pin_attempts where phone = v_phone and not ok
                      and (v_fifth is null or at <= v_fifth or at > v_fifth + interval '30 minutes')) >= 10
                then 'locked' else 'wrong' end;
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
-- 6. Problems: the hourly limits look at any 60 minutes, as the limits themselves do (a lathi stopped across a
--    clock hour showed nothing before). The record-open row had the same gap and is fixed too.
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
      select max(w.at), 'Hourly search limit reached', max(f.name), null::text, count(*)::int
        from (select firm_id, at, count(*) over (partition by firm_id order by at range between interval '1 hour' preceding and current row) as n
                from public.search_log where at > now() - interval '2 days') w
        join public.firms f on f.id = w.firm_id
       where w.n >= v_typed
       group by w.firm_id
      union all
      select max(w.at), 'Hourly lock limit reached', max(f.name), null::text, count(*)::int
        from (select firm_id, at, count(*) over (partition by firm_id order by at range between interval '1 hour' preceding and current row) as n
                from public.lock_history where event = 'locked' and at > now() - interval '2 days') w
        join public.firms f on f.id = w.firm_id
       where w.n >= v_locks
       group by w.firm_id
      union all
      select max(w.at), 'Hourly record limit reached', max(u.name), max(f.name), count(*)::int
        from (select user_id, at, count(*) over (partition by user_id order by at range between interval '1 hour' preceding and current row) as n
                from public.person_views where at > now() - interval '2 days') w
        join public.app_users u on u.id = w.user_id left join public.firms f on f.id = u.firm_id
       where w.n >= v_pages
       group by w.user_id
    ) x), '[]'::jsonb);
end $function$;
