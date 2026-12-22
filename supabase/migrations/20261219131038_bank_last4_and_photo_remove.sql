-- Owner review (2026-12-19): two gaps between the approved screens and the database.
-- 1. The full bank account number goes only to the owner of the lathi that added the person (they need it to
--    correct it). Everyone else gets the last 4 digits, as the screens show ("•••• 7394"). Searching and the
--    duplicate checks still use the full number, inside the database.
-- 2. An owner who may edit a person can remove their photo. The database clears it and names the old file;
--    the website then deletes that file through the Storage API (deleting storage rows in SQL would leave the
--    file behind). A file can be deleted only once no person uses it, so a page never shows a broken photo.

-------------------------------------------------------------------------------
-- 1. The person page: the full bank number only for the adding lathi's owner
-------------------------------------------------------------------------------

create or replace function public.open_person(p_person_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(); p public.people; mine public.locks; v_edit boolean; v_full_bank boolean;
begin
  if (select count(*) from public.person_views where user_id = u.id and at > now() - interval '1 hour')
     >= private.setting_int('page_open_limit_per_hour') then
    raise exception 'saakh:page_limit';
  end if;
  select * into p from public.people where id = p_person_id;
  select * into mine from public.locks where person_id = p_person_id and firm_id = u.firm_id;
  if p.id is null or not (mine.firm_id is not null or (not p.hidden and private.is_listed(p.id))) then
    raise exception 'saakh:not_found';
  end if;
  insert into public.person_views (user_id, person_id) values (u.id, p.id);
  v_edit := u.kind = 'master' and private.can_edit_person(p.id, u.firm_id);
  v_full_bank := u.kind = 'master' and p.added_by_firm = u.firm_id;

  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'gst', p.gst,
      'aadhaar_last4', p.aadhaar_last4,
      'bank_account', case when v_full_bank then p.bank_account end, 'bank_last4', right(p.bank_account, 4),
      'site_location', p.site_location, 'photo_path', p.photo_path),
    'can_edit', v_edit,
    'can_add_photo', v_edit or (u.kind = 'master' and p.photo_path is null and coalesce(mine.is_locked, false)),
    'on_hold', p.hidden or coalesce(mine.admin_hidden, false),
    'lock_count', private.active_lock_count(p.id),
    'my_lock', case when mine.is_locked then jsonb_build_object('note', mine.note, 'locked_at', mine.locked_at) end,
    'other_locks', coalesce((select jsonb_agg(jsonb_build_object(
        'firm_id', f.id, 'firm', f.name, 'owner_name', f.owner_name, 'location', f.location, 'phone', f.phone,
        'note', l.note, 'locked_at', l.locked_at) order by l.locked_at desc)
        from public.locks l join public.firms f on f.id = l.firm_id
        where l.person_id = p.id and l.is_locked and not l.hidden and not l.admin_hidden
          and l.firm_id <> u.firm_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'event', h.event, 'reason', h.reason, 'note', h.note, 'at', h.at, 'firm', f.name, 'location', f.location)
        order by h.at desc, h.id desc)
        from (select * from public.lock_history hh where hh.person_id = p.id
              and (hh.firm_id = u.firm_id or not exists (select 1 from public.locks l
                   where l.firm_id = hh.firm_id and l.person_id = hh.person_id and (l.hidden or l.admin_hidden)))
              order by hh.at desc, hh.id desc limit 50) h
        join public.firms f on f.id = h.firm_id), '[]'::jsonb));
end $$;

-------------------------------------------------------------------------------
-- 2. Removing a photo
-------------------------------------------------------------------------------

-- Clears the person's photo and returns the old file's path (null if there was none) for the website to delete.
-- The same owners who may edit the person; once another lathi locks them, only the admin may (admin_update_person).
create function public.remove_person_photo(p_person_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.app_users := private.member(true); v_old text;
begin
  if not private.can_edit_person(p_person_id, u.firm_id) then raise exception 'saakh:not_allowed'; end if;
  select photo_path into v_old from public.people where id = p_person_id for update;
  update public.people set photo_path = null where id = p_person_id and photo_path is not null;
  return v_old;
end $$;

-- A file may be deleted by someone who may upload into that person's folder, and only once no person uses it.
create function private.photo_deletable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.photo_writer(p_name)
     and not exists (select 1 from public.people where photo_path = p_name)
$$;

create policy "person photos: owner deletes unused files" on storage.objects for delete to authenticated
  using (bucket_id = 'person-photos' and private.photo_deletable(name));

-------------------------------------------------------------------------------
-- 3. Who may call the new functions
-------------------------------------------------------------------------------

revoke execute on function public.remove_person_photo(uuid), private.photo_deletable(text) from public, anon, authenticated;
grant execute on function public.remove_person_photo(uuid) to authenticated;
-- The storage rule runs as the signed-in user, so it needs this one too.
grant execute on function private.photo_deletable(text) to authenticated;
