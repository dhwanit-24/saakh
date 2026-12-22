-- Found while writing tests: the server-side filter in My locks treated digits in a name as a
-- phone search. The app filters this short list itself, so the server takes no query at all.

drop function public.my_locks(text);

create function public.my_locks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'phone', p.phone, 'lock_count', private.active_lock_count(p.id),
      'locked_at', l.locked_at, 'on_hold', l.admin_hidden or p.hidden) order by l.locked_at desc, p.name)
    from public.locks l join public.people p on p.id = l.person_id
    where l.firm_id = u.firm_id and l.is_locked), '[]'::jsonb);
end $$;

revoke execute on function public.my_locks() from public, anon;
grant execute on function public.my_locks() to authenticated;
