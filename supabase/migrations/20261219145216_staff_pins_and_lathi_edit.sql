-- Step 4 (2026-12-19, owner's decisions):
-- 1. Staff without Google: the owner makes a 6-digit PIN for a mobile. The staff phone signs in with a device
--    session (Supabase anonymous sign-in) plus mobile + PIN; a right PIN only creates a request, and the owner
--    approves every new phone. Every try is recorded; 5 wrong PINs lock the mobile for 30 minutes, 10 until a new
--    PIN; a phone may try 5 times in 10 minutes; more than 300 wrong tries in 10 minutes pause it for everyone.
--    An unknown mobile and a wrong PIN get the same answer. Staff of both kinds count toward the 5-staff cap.
-- 2. The owner edits the lathi's details (all four, including the mobile).
-- 3. The current join code can be shown again, and codes and PINs come from a secure random source.

-------------------------------------------------------------------------------
-- 1. Tables (closed like every other table: RLS on, no policies, no grants)
-------------------------------------------------------------------------------

create table public.staff_pins (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 100),
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  pin_hash text not null,                       -- bcrypt; the PIN itself is never stored
  wrong_count int not null default 0,           -- wrong PINs since the last right one or the last new PIN
  locked_until timestamptz,                     -- 'infinity' = until the owner makes a new PIN
  -- The staff account once a phone is approved. It follows the account when a new phone takes over.
  user_id uuid unique references public.app_users (id) on delete cascade on update cascade,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index on public.staff_pins (firm_id);

-- A phone waiting for the owner's approval. One per staff member and one per phone; runs out after 30 minutes.
create table public.staff_requests (
  id bigint generated always as identity primary key,
  staff_pin_id bigint not null unique references public.staff_pins (id) on delete cascade,
  device_user uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Every PIN try, right or wrong. Kept 30 days for the admin to review.
create table public.staff_pin_attempts (
  id bigint generated always as identity primary key,
  phone text not null,
  device_user uuid,
  ok boolean not null,
  at timestamptz not null default now()
);
create index on public.staff_pin_attempts (at);
create index on public.staff_pin_attempts (device_user, at);

alter table public.staff_pins enable row level security;
alter table public.staff_requests enable row level security;
alter table public.staff_pin_attempts enable row level security;
revoke all on table public.staff_pins, public.staff_requests, public.staff_pin_attempts from anon, authenticated;

-------------------------------------------------------------------------------
-- 2. Helpers
-------------------------------------------------------------------------------

-- 6 random digits from the secure random source (pgcrypto), never random().
create function private.new_code6() returns text
language sql volatile set search_path = '' as $$
  select lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0')
$$;

-- Staff of both kinds: accounts, plus PIN staff whose phone isn't approved yet.
create function private.staff_count(p_firm uuid) returns int
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.app_users where firm_id = p_firm and kind = 'staff')::int
       + (select count(*) from public.staff_pins where firm_id = p_firm and user_id is null)::int
$$;

-------------------------------------------------------------------------------
-- 3. The join code (staff with Google): secure codes, both kinds count, show the current code
-------------------------------------------------------------------------------

create or replace function public.create_staff_code() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_code text; v_exp timestamptz := now() + interval '10 minutes';
begin
  if private.staff_count(u.firm_id) >= 5 then raise exception 'saakh:staff_full'; end if;
  delete from public.staff_codes where firm_id = u.firm_id and used_at is null;
  loop
    v_code := private.new_code6();
    exit when not exists (select 1 from public.staff_codes where code = v_code and used_at is null and expires_at > now());
  end loop;
  insert into public.staff_codes (firm_id, code, created_by, expires_at) values (u.firm_id, v_code, u.id, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

-- Re-opening "Add staff" shows the code already given out instead of cancelling it.
create function public.current_staff_code() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  return (select jsonb_build_object('code', code, 'expires_at', expires_at) from public.staff_codes
          where firm_id = u.firm_id and used_at is null and expires_at > now() order by expires_at desc limit 1);
end $$;

create or replace function public.join_as_staff(p_code text, p_name text, p_phone text) returns text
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
  if private.staff_count(c.firm_id) >= 5 then return 'staff_full'; end if;
  insert into public.app_users (id, name, email, phone, firm_id, kind) values (v_uid, v_name, v_email, v_phone, c.firm_id, 'staff');
  update public.staff_codes set used_at = now(), used_by = v_uid where id = c.id;
  return 'ok';
end $$;

-------------------------------------------------------------------------------
-- 4. PIN staff: the owner's side
-------------------------------------------------------------------------------

create function public.create_staff_pin(p_name text, p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_name text := private.valid_name(p_name); v_phone text := private.valid_phone(p_phone);
  v_pin text := private.new_code6(); v_id bigint;
begin
  if private.staff_count(u.firm_id) >= 5 then raise exception 'saakh:staff_full'; end if;
  begin
    insert into public.staff_pins (firm_id, name, phone, pin_hash, created_by)
    values (u.firm_id, v_name, v_phone, extensions.crypt(v_pin, extensions.gen_salt('bf')), u.id)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
  return jsonb_build_object('id', v_id, 'pin', v_pin);  -- the only time the PIN leaves the database
end $$;

-- A forgotten or leaked PIN: a new one, which also unlocks the mobile and drops any waiting request.
create function public.new_staff_pin(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_pin text := private.new_code6();
begin
  update public.staff_pins set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf')), wrong_count = 0, locked_until = null
    where id = p_id and firm_id = u.firm_id;
  if not found then raise exception 'saakh:not_found'; end if;
  delete from public.staff_requests where staff_pin_id = p_id;
  return jsonb_build_object('pin', v_pin);
end $$;

-- The owner lets a waiting phone in. First time: the staff account is made. Later: the account moves to the
-- new phone (its recent searches move too) and the old phone's session is deleted, so it is signed out.
create function public.approve_staff_request(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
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
    delete from auth.users where id = s.user_id;
  end if;
  delete from public.staff_requests where id = p_id;
end $$;

create function public.reject_staff_request(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  delete from public.staff_requests r using public.staff_pins s
    where r.id = p_id and s.id = r.staff_pin_id and s.firm_id = u.firm_id;
  if not found then raise exception 'saakh:not_found'; end if;
end $$;

-- Removing a PIN staff member: their PIN and, if a phone was approved, their account (that phone is signed out).
-- remove_staff(user id) works for them too: deleting the account removes the PIN record (on delete cascade).
create function public.remove_staff_pin(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); s public.staff_pins;
begin
  select * into s from public.staff_pins where id = p_id and firm_id = u.firm_id;
  if not found then raise exception 'saakh:not_found'; end if;
  if s.user_id is not null then
    delete from auth.users where id = s.user_id;
  else
    delete from public.staff_pins where id = p_id;
  end if;
end $$;

-- Both kinds of staff, with each one's state: active, new (no phone approved yet), waiting (a request), locked.
create or replace function public.list_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
             'joined_at', p.created_at)
      from public.staff_pins p left join public.staff_requests r on r.staff_pin_id = p.id
      where p.firm_id = u.firm_id) t), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 5. PIN staff: the phone's side (a device session from Supabase anonymous sign-in)
-------------------------------------------------------------------------------

-- Returns: waiting | wrong | locked | too_many | busy. Never raises for a wrong PIN, so the record of the try
-- is kept (a raise would undo it).
create function public.staff_sign_in(p_phone text, p_pin text) returns text
language plpgsql security definer set search_path = '' as $$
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
    return 'wrong';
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
end $$;

-- For the waiting screen: which lathi this phone waits for, and whether the request ran out.
create function public.my_staff_request() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('state', case when r.expires_at > now() then 'waiting' else 'expired' end,
           'name', s.name, 'lathi', f.name, 'owner_name', f.owner_name, 'expires_at', r.expires_at)
  from public.staff_requests r
  join public.staff_pins s on s.id = r.staff_pin_id
  join public.firms f on f.id = s.firm_id
  where r.device_user = auth.uid()
$$;

-------------------------------------------------------------------------------
-- 6. The owner edits the lathi's details
-------------------------------------------------------------------------------

create function public.update_firm(p_firm_name text, p_owner_name text, p_phone text, p_location text) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_name text := private.valid_name(p_firm_name); v_owner text := private.valid_name(p_owner_name);
  v_phone text := private.valid_phone(p_phone); v_place text := private.valid_name(p_location);
begin
  begin
    update public.firms set name = v_name, owner_name = v_owner, phone = v_phone, location = v_place where id = u.firm_id;
  exception when unique_violation then
    raise exception 'saakh:conflict';
  end;
  update public.app_users set name = v_owner, phone = v_phone where id = u.id;
end $$;

-------------------------------------------------------------------------------
-- 7. Nightly clean-up: also old PIN tries and expired requests
-------------------------------------------------------------------------------

create or replace function private.daily_maintenance() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.search_log where at < now() - interval '1 month';
  delete from public.person_views where at < now() - interval '2 days';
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
end $$;

-------------------------------------------------------------------------------
-- 8. Who may call what
-------------------------------------------------------------------------------

revoke execute on function private.new_code6(), private.staff_count(uuid) from public, anon, authenticated;
revoke execute on function
  public.current_staff_code(), public.create_staff_pin(text, text), public.new_staff_pin(bigint),
  public.approve_staff_request(bigint), public.reject_staff_request(bigint), public.remove_staff_pin(bigint),
  public.staff_sign_in(text, text), public.my_staff_request(), public.update_firm(text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.current_staff_code(), public.create_staff_pin(text, text), public.new_staff_pin(bigint),
  public.approve_staff_request(bigint), public.reject_staff_request(bigint), public.remove_staff_pin(bigint),
  public.staff_sign_in(text, text), public.my_staff_request(), public.update_firm(text, text, text, text)
to authenticated;
