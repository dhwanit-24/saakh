-- Step 6 (2026-12-19): the Locked tab has a second list, "Unlocked": the people this lathi unlocked, newest first,
-- with the reason (a pale green "Paid back" tag). "Added by mistake" unlocks are hidden from history, so they are
-- left out here too. Owner and staff see the same list, like My locks.

create or replace function public.my_unlocks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.app_users := private.member();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'phone', p.phone, 'photo_path', p.photo_path,
      'unlocked_at', l.unlocked_at, 'reason', l.unlock_reason) order by l.unlocked_at desc, p.name)
    from (select * from public.locks
          where firm_id = u.firm_id and not is_locked and not hidden and unlocked_at is not null
          order by unlocked_at desc limit 200) l
    join public.people p on p.id = l.person_id), '[]'::jsonb);
end $$;

revoke execute on function public.my_unlocks() from public, anon, authenticated;
grant execute on function public.my_unlocks() to authenticated;
