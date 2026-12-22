-- A suspended ("unpaid") lathi now says why:
--   * "subscription expired": its owner is asked to pay (the nightly expiry is always this kind);
--   * any other reason: its owner and staff read the admin's reason and are asked to contact Saakh.
-- Rule kept by a check: a lathi that is not suspended carries no pause reason.

alter table public.firms
  add column pause_reason text,
  add column pause_for_payment boolean not null default true,
  add constraint firms_pause_reason_len check (char_length(pause_reason) <= 300),
  add constraint firms_pause_only_when_unpaid check (status = 'unpaid' or (pause_reason is null and pause_for_payment));

-------------------------------------------------------------------------------
-- 1. Approve, extend, suspend, restore, reject, remove (one more argument: p_for_payment)
-------------------------------------------------------------------------------
drop function public.admin_set_firm_status(uuid, public.firm_status, text, date);

create function public.admin_set_firm_status(p_firm_id uuid, p_status public.firm_status,
  p_reason text default null, p_paid_until date default null, p_for_payment boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_people uuid[]; v_paid date;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  v_pay boolean := coalesce(p_for_payment, false);
begin
  perform private.admin();
  if p_status = 'waiting' then raise exception 'saakh:invalid_status'; end if;
  select coalesce(p_paid_until, paid_until) into v_paid from public.firms where id = p_firm_id;
  if not found then raise exception 'saakh:not_found'; end if;
  -- A real date at most 10 years ahead ('infinity' would break every screen of that lathi).
  if v_paid is not null and (not isfinite(v_paid) or v_paid > private.today() + 3650) then raise exception 'saakh:invalid_date'; end if;

  if p_status = 'removed' then
    -- Erase the lathi, its logins, its locks, and anyone no other lathi has on record.
    select array_agg(person_id) into v_people from public.locks where firm_id = p_firm_id;
    delete from auth.users where id in (select id from public.app_users where firm_id = p_firm_id);
    delete from public.firms where id = p_firm_id;
    delete from public.people p where p.id = any (coalesce(v_people, '{}'))
      and not exists (select 1 from public.locks l where l.person_id = p.id);
    perform private.log_admin('firm_removed', p_firm_id::text, v_reason);
    return;
  end if;

  if p_status = 'rejected' and v_reason is null then raise exception 'saakh:reason_required'; end if;
  -- A pause says why: the subscription, or a reason the lathi can read.
  if p_status = 'unpaid' and not v_pay and v_reason is null then raise exception 'saakh:reason_required'; end if;
  if p_status in ('active', 'payment_due') and (v_paid is null or v_paid < private.today()) then
    raise exception 'saakh:paid_until_required';
  end if;
  update public.firms
    set status = p_status,
        reject_reason = case when p_status = 'rejected' then v_reason end,
        pause_reason = case when p_status = 'unpaid' then v_reason end,
        pause_for_payment = case when p_status = 'unpaid' then v_pay else true end,
        paid_until = v_paid
    where id = p_firm_id;
  perform private.log_admin('firm_' || p_status::text, p_firm_id::text,
    case when p_status = 'unpaid' and v_pay then concat_ws(' · ', 'subscription expired', v_reason) else v_reason end);
end $$;

-------------------------------------------------------------------------------
-- 2. The lathi's own view (me) and the admin's list show the pause reason
-------------------------------------------------------------------------------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', u.id, 'name', u.name, 'kind', u.kind, 'email', u.email, 'phone', u.phone,
    'firm', case when f.id is null then null else jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'reject_reason', f.reject_reason, 'paid_until', f.paid_until,
      'pause_reason', f.pause_reason, 'pause_for_payment', f.pause_for_payment,
      'days_left', f.paid_until - private.today(), 'usable', private.usable(f.id), 'created_at', f.created_at) end)
  from public.app_users u left join public.firms f on f.id = u.firm_id
  where u.id = auth.uid()
$$;

create or replace function public.admin_list_firms(p_status public.firm_status default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
      'status', f.status, 'paid_until', f.paid_until, 'created_at', f.created_at,
      'pause_reason', f.pause_reason, 'pause_for_payment', f.pause_for_payment,
      'email', (select email from public.app_users where firm_id = f.id and kind = 'master' limit 1),
      'staff', (select count(*) from public.app_users where firm_id = f.id and kind = 'staff'),
      'active_locks', (select count(*) from public.locks where firm_id = f.id and is_locked)) order by f.created_at desc)
    from public.firms f where p_status is null or f.status = p_status), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 3. Who may call what
-------------------------------------------------------------------------------
revoke execute on function public.admin_set_firm_status(uuid, public.firm_status, text, date, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_firm_status(uuid, public.firm_status, text, date, boolean) to authenticated;
