-- Fixes from the independent review of the photo-access change (2026-12-22). Applied on the test project first.

-- 1. Every photo check looks a person up by their photo file, which read the whole people table each time
--    (each photo link, each delete check, each row of a bucket listing). Older than the photo change; same behaviour.
create index if not exists people_photo_path_idx on public.people (photo_path) where photo_path is not null;

-- 2. Saving who was shown: one row per person, always in the same order, so two searches by the same login at the
--    same moment can't deadlock (and a repeated id can't fail the search).
create or replace function private.shown(p_user uuid, p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.shown_people (user_id, person_id)
  select p_user, x from (select distinct x from unnest(p_ids) x where x is not null) s order by x
  on conflict (user_id, person_id) do update set at = excluded.at
$$;
revoke execute on function private.shown(uuid, uuid[]) from public, anon, authenticated;
