-- Photo access (the owner's decision 7, 2026-12-22): a login sees a listed person's photo only after Saakh showed it
-- that person (a search, the check before locking, or opening the record) in the last day. Its own lathi's locks,
-- the admin and the login's own uploads are as before. So listing the photo bucket returns only those photos, and
-- copying every photo needs searches, which have hourly limits. Applied on the test project first.

-- Who was shown whom, newest time only. Kept one day (the nightly job clears older rows).
create table public.shown_people (
  user_id uuid not null,
  person_id uuid not null references public.people (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (user_id, person_id)
);
create index on public.shown_people (person_id);
alter table public.shown_people enable row level security;
revoke all on public.shown_people from public, anon, authenticated;

create or replace function private.shown(p_user uuid, p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.shown_people (user_id, person_id)
  select p_user, x from unnest(p_ids) x where x is not null
  on conflict (user_id, person_id) do update set at = excluded.at
$$;
revoke execute on function private.shown(uuid, uuid[]) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- The photo rule
-------------------------------------------------------------------------------
create or replace function private.photo_reader(p_name text) returns boolean
language sql stable security definer set search_path = '' as $function$
  select private.session_ok() and (exists (
      select 1 from public.app_users u
      where u.id = auth.uid() and (u.kind = 'admin' or (private.usable(u.firm_id) and exists (
        select 1 from public.people p
        where p.photo_path = p_name and not p.hidden
          and (exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = u.firm_id)
               or (private.is_listed(p.id) and (
                     exists (select 1 from public.shown_people s
                             where s.user_id = u.id and s.person_id = p.id and s.at > now() - interval '1 day')
                  or exists (select 1 from public.person_views v
                             where v.user_id = u.id and v.person_id = p.id and v.at > now() - interval '1 day'))))))))
    or (private.photo_writer(p_name) and not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'person-photos' and o.name = p_name and o.owner_id is not null and o.owner_id <> auth.uid()::text)))
$function$;

-------------------------------------------------------------------------------
-- Searches and the check before locking remember who they showed (opening a record is already in person_views)
-------------------------------------------------------------------------------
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
  perform private.shown(u.id, array(select (e ->> 'id')::uuid from jsonb_array_elements(v_res) e));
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

  if v_res ? 'person' then perform private.shown(u.id, array[(v_res -> 'person' ->> 'id')::uuid]); end if;
  insert into public.search_log (user_id, firm_id, query, results)
  values (u.id, u.firm_id, v_phone, case when v_res ? 'person' then 1 else 0 end);
  return v_res;
end $function$;

-------------------------------------------------------------------------------
-- A staff member approved on a new phone keeps what they were shown (as their searches and opens already move)
-------------------------------------------------------------------------------
create or replace function public.approve_staff_request(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $function$
declare u public.app_users := private.member(true); r public.staff_requests; s public.staff_pins;
begin
  select * into r from public.staff_requests where id = p_id for update;
  if not found then raise exception 'saakh:not_found'; end if;
  select * into s from public.staff_pins where id = r.staff_pin_id for update;
  if s.firm_id is distinct from u.firm_id then raise exception 'saakh:not_found'; end if;
  if r.expires_at <= now() then raise exception 'saakh:request_expired'; end if;
  if exists (select 1 from public.app_users where id = r.device_user) then raise exception 'saakh:not_found'; end if;
  if s.user_id is null then
    insert into public.app_users (id, name, email, phone, firm_id, kind) values (r.device_user, s.name, null, s.phone, s.firm_id, 'staff');
    update public.staff_pins set user_id = r.device_user where id = s.id;
  else
    update public.app_users set id = r.device_user where id = s.user_id;  -- staff_pins.user_id follows
    update public.search_log set user_id = r.device_user where user_id = s.user_id;
    update public.person_views set user_id = r.device_user where user_id = s.user_id;
    update public.shown_people set user_id = r.device_user where user_id = s.user_id;
    delete from auth.users where id = s.user_id;
  end if;
  delete from public.staff_requests where id = p_id;
end $function$;

-------------------------------------------------------------------------------
-- The nightly job also clears who-was-shown rows older than a day
-------------------------------------------------------------------------------
create or replace function private.daily_maintenance() returns void
language plpgsql security definer set search_path = '' as $function$
begin
  delete from public.search_log where at < now() - interval '1 month';
  delete from public.person_views where at < now() - interval '2 days';
  delete from public.shown_people where at < now() - interval '1 day';
  delete from public.join_attempts where at < now() - interval '1 day';
  delete from public.staff_codes where expires_at < now() - interval '1 day';
  delete from public.staff_pin_attempts where at < now() - interval '30 days';
  delete from public.staff_requests where expires_at < now();
  -- Sign-ins (Google or a staff phone) that never got a Saakh account are removed after 7 days.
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
end $function$;
