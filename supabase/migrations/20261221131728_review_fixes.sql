-- Fixes from the independent review of 2026-12-21's changes.

-------------------------------------------------------------------------------
-- 1. Locking: back to rewriting a record's details when no lathi lists it (as before 2026-12-21).
--    The admin's "Remove lock" and "hold" are the same switch, so treating a held lock as keeping its record
--    also kept the old details after a lock was removed, and dropped what the next lathi typed.
--    Locking by record id still needs a record the lathi can see.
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

-------------------------------------------------------------------------------
-- 2. Staff sign-in, unknown mobile: count wrong tries exactly as a real PIN does. Tries during the 30-minute
--    lock answer "locked" but don't count towards the 10 that lock it for good.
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
  if (select count(*) from public.staff_pin_attempts where device_user = v_uid and not ok and at > now() - interval '10 minutes') >= 5 then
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
-- 3. Photos: an owner who may add a photo sees only the files they uploaded themselves (and the photo of a
--    record they can see), not an earlier lathi's leftover file in the same person's folder.
-------------------------------------------------------------------------------
create or replace function private.photo_reader(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.app_users u
      where u.id = auth.uid() and (u.kind = 'admin' or (private.usable(u.firm_id) and exists (
        select 1 from public.people p
        where p.photo_path = p_name and not p.hidden
          and (private.is_listed(p.id) or exists (select 1 from public.locks l where l.person_id = p.id and l.firm_id = u.firm_id))))))
    or (private.photo_writer(p_name) and not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'person-photos' and o.name = p_name and o.owner_id is not null and o.owner_id <> auth.uid()::text))
$$;
