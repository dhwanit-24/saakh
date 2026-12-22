-- Step 8 (2026-12-19): the admin's Users screen can remove a staff member's access.
-- Applied on the test project after the owner's yes (the Supabase tool asks to confirm it because it deletes a login).

-- Staff only: an owner is removed together with their lathi, and the admin can't remove themselves.
create or replace function public.admin_remove_user(p_user_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.app_users;
begin
  perform private.admin();
  select * into v from public.app_users where id = p_user_id;
  if v.id is null then raise exception 'saakh:not_found'; end if;
  if v.kind <> 'staff' then raise exception 'saakh:not_allowed'; end if;
  delete from auth.users where id = p_user_id;
  perform private.log_admin('user_removed', v.firm_id::text,
    v.name || coalesce(': ' || nullif(left(btrim(p_reason), 300), ''), ''));
end $$;

revoke execute on function public.admin_remove_user(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_remove_user(uuid, text) to authenticated;
