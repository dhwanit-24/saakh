-- Two "make a code" taps at the same moment could leave two live codes: each deleted the older codes before
-- either had saved its own. Making a code now first waits for its lathi's row, so codes are made one at a time
-- and the newest always replaces the others. (Found while testing step 4 in the browser, 2026-12-19.)
create or replace function public.create_staff_code() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_code text; v_exp timestamptz := now() + interval '10 minutes';
begin
  perform 1 from public.firms where id = u.firm_id for update;
  if private.staff_count(u.firm_id) >= 5 then raise exception 'saakh:staff_full'; end if;
  delete from public.staff_codes where firm_id = u.firm_id and used_at is null;
  loop
    v_code := private.new_code6();
    exit when not exists (select 1 from public.staff_codes where code = v_code and used_at is null and expires_at > now());
  end loop;
  insert into public.staff_codes (firm_id, code, created_by, expires_at) values (u.firm_id, v_code, u.id, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;
