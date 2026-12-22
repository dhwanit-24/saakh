-- Step 8 (2026-12-19): what the admin screens need beyond the existing admin functions.
--   Users:     a list of everyone signed in to Saakh ("Remove access" is in the next migration).
--   Activity:  every lock and unlock by every lathi, together with every admin action, newest first.
--   Problems:  what went wrong lately: wrong staff join codes, wrong staff PINs, people who hit an hourly limit.
--   Settings:  a help WhatsApp number and help hours for Get help; WhatsApp numbers must be Indian mobiles.

-------------------------------------------------------------------------------
-- 1. Help contact on Get help (empty number = use the payment WhatsApp; empty hours = no hours line)
-------------------------------------------------------------------------------
insert into public.settings (key, value) values ('help_whatsapp', '""'), ('help_hours', '""') on conflict (key) do nothing;

create or replace function public.get_public_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(key, value) from public.settings
  where key in ('support_contacts', 'terms_version', 'membership_price_inr', 'payment_whatsapp', 'payment_message',
                'help_whatsapp', 'help_hours')
$$;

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
  elsif p_key in ('payment_whatsapp', 'help_whatsapp') then
    -- A 10-digit Indian mobile; only the help number may be empty.
    if jsonb_typeof(p_value) <> 'string' or not (v ~ '^[6-9][0-9]{9}$' or (p_key = 'help_whatsapp' and v = '')) then
      raise exception 'saakh:invalid_setting';
    end if;
  elsif jsonb_typeof(p_value) <> 'string' or char_length(v) > 500 then
    raise exception 'saakh:invalid_setting';
  end if;
  update public.settings set value = p_value where key = p_key;
  perform private.log_admin('setting_changed', p_key, null);
end $$;

-------------------------------------------------------------------------------
-- 2. Users
-------------------------------------------------------------------------------
create or replace function public.admin_list_users() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', u.id, 'name', u.name, 'email', u.email, 'phone', u.phone, 'kind', u.kind,
      'firm_id', u.firm_id, 'firm', f.name, 'created_at', u.created_at,
      'pin', exists (select 1 from public.staff_pins s where s.user_id = u.id)) order by u.created_at desc)
    from public.app_users u left join public.firms f on f.id = u.firm_id), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 3. Activity log
-------------------------------------------------------------------------------
create index if not exists lock_history_at_idx on public.lock_history (at desc);

create or replace function public.admin_activity(p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n int := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  perform private.admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
      (select h.at, h.event::text as action, p.name as person, f.name as firm, u.name as who, h.reason::text as reason
         from public.lock_history h
         join public.firms f on f.id = h.firm_id
         join public.people p on p.id = h.person_id
         left join public.app_users u on u.id = h.by_user
        order by h.at desc limit n)
      union all
      (select a.at, a.action, null, f.name, u.name, a.reason
         from public.admin_log a
         left join public.firms f on f.id::text = a.target
         left join public.app_users u on u.id = a.admin_id
        order by a.at desc limit n)
      order by at desc limit n) x), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 4. Problems (last 2 days; wrong join codes are kept for 1 day by the nightly clean-up)
-------------------------------------------------------------------------------
create or replace function public.admin_problems() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_typed int := private.setting_int('typed_search_limit_per_hour');
  v_pages int := private.setting_int('page_open_limit_per_hour');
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
      -- Clock hours, a close stand-in for the rolling hour the limits use.
      select max(l.at), 'Hourly search limit reached', max(u.name), max(f.name), count(*)::int
        from (select user_id, max(at) as at from public.search_log where at > now() - interval '2 days'
              group by user_id, date_trunc('hour', at) having count(*) >= v_typed) l
        join public.app_users u on u.id = l.user_id left join public.firms f on f.id = u.firm_id
       group by l.user_id
      union all
      select max(l.at), 'Hourly record limit reached', max(u.name), max(f.name), count(*)::int
        from (select user_id, max(at) as at from public.person_views where at > now() - interval '2 days'
              group by user_id, date_trunc('hour', at) having count(*) >= v_pages) l
        join public.app_users u on u.id = l.user_id left join public.firms f on f.id = u.firm_id
       group by l.user_id
    ) x), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- 5. Who may call what
-------------------------------------------------------------------------------
revoke execute on function public.admin_list_users(), public.admin_activity(integer), public.admin_problems()
  from public, anon, authenticated;
grant execute on function public.admin_list_users(), public.admin_activity(integer), public.admin_problems() to authenticated;
