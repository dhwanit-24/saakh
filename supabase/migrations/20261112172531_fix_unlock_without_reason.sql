-- Unlocking without a reason crashed: hidden became null instead of false.

create or replace function public.unlock_person(p_person_id uuid, p_reason public.unlock_reason default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true);
begin
  update public.locks
    set is_locked = false, unlock_reason = p_reason, unlocked_at = now(),
        hidden = coalesce(p_reason = 'added_by_mistake', false)  -- a mistaken lock is no longer shown to anyone
    where firm_id = u.firm_id and person_id = p_person_id and is_locked;
  if not found then raise exception 'saakh:not_locked'; end if;
  insert into public.lock_history (firm_id, person_id, event, reason, by_user)
  values (u.firm_id, p_person_id, 'unlocked', p_reason, u.id);
end $$;
