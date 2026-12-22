-- Hole found in review: check_person showed a person's details for any phone number, with no limit
-- and no log, so it could be used to read the list around the search limit.
-- It now counts toward the typed-search limit and is logged like a search.
-- Also: the admin log shows firm names, not only ids.

create or replace function public.check_person(p_phone text, p_name text, p_gst text default null,
  p_aadhaar_last4 text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
  v_phone text := private.valid_phone(p_phone); v_name text := private.valid_name(p_name);
  v_gst text := private.valid_gst(p_gst); v_a4 text := private.valid_aadhaar4(p_aadhaar_last4);
  by_phone uuid; by_gst uuid; v_match uuid; v_possible uuid; v_res jsonb;
begin
  if (select count(*) from public.search_log where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('typed_search_limit_per_hour') then
    raise exception 'saakh:search_limit';
  end if;

  select id into by_phone from public.people where phone = v_phone;
  if v_gst is not null then select id into by_gst from public.people where gst = v_gst; end if;
  v_match := coalesce(by_phone, by_gst);

  if by_phone is not null and by_gst is not null and by_phone <> by_gst then
    v_res := jsonb_build_object('match', 'conflict');
  elsif v_match is not null
        and ((select hidden from public.people where id = v_match)
             or exists (select 1 from public.locks where person_id = v_match and firm_id = u.firm_id and admin_hidden)) then
    v_res := jsonb_build_object('match', 'on_hold');
  elsif v_match is not null and private.is_listed(v_match) then
    v_res := jsonb_build_object('match', case when by_phone is not null then 'phone' else 'gst' end,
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

create or replace function public.admin_log_entries(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc)
    from (select a.id, a.at, a.action, a.target, a.reason, f.name as firm, u.name as admin
          from public.admin_log a
          left join public.firms f on f.id::text = a.target
          left join public.app_users u on u.id = a.admin_id
          order by a.at desc, a.id desc limit least(greatest(p_limit, 1), 500)) x), '[]'::jsonb);
end $$;

revoke execute on function public.check_person(text, text, text, text), public.admin_log_entries(int) from public, anon;
grant execute on function public.check_person(text, text, text, text), public.admin_log_entries(int) to authenticated;
