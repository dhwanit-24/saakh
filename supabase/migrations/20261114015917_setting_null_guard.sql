-- Found while writing tests: a missing value reached the table and failed with a raw error.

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
  elsif jsonb_typeof(p_value) <> 'string' or char_length(v) > 500
     or (p_key = 'app_download_url' and v <> '' and v !~ '^https://') then
    raise exception 'saakh:invalid_setting';
  end if;
  update public.settings set value = p_value where key = p_key;
  perform private.log_admin('setting_changed', p_key, null);
end $$;
