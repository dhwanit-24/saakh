-- Daily clean-up job and the private firm-photo bucket.

create extension if not exists pg_cron;

-- 21:30 UTC = 03:00 IST.
select cron.schedule('saakh-daily-maintenance', '30 21 * * *', 'select private.daily_maintenance()');

-- Firm photos: private bucket. The app shrinks each photo to 512px JPEG (under ~200 KB) first.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('firm-photos', 'firm-photos', false, 300000, array['image/jpeg'])
on conflict (id) do nothing;

-- Signed-in members of usable firms (and the admin) may see photos.
create function private.photo_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.app_users u left join public.firms f on f.id = u.firm_id
    where u.id = auth.uid() and (u.kind = 'admin' or f.status in ('active', 'payment_due')))
$$;

-- The folder a master may write to: their own firm's id.
create function private.photo_folder() returns text
language sql stable security definer set search_path = '' as $$
  select u.firm_id::text from public.app_users u join public.firms f on f.id = u.firm_id
  where u.id = auth.uid() and u.kind = 'master' and f.status in ('active', 'payment_due')
$$;

grant usage on schema private to authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.photo_reader(), private.photo_folder() to authenticated;

create policy "firm photos: members read" on storage.objects for select to authenticated
  using (bucket_id = 'firm-photos' and private.photo_reader());
create policy "firm photos: master uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'firm-photos' and (storage.foldername(name))[1] = private.photo_folder());
create policy "firm photos: master replaces" on storage.objects for update to authenticated
  using (bucket_id = 'firm-photos' and (storage.foldername(name))[1] = private.photo_folder());
create policy "firm photos: master deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'firm-photos' and (storage.foldername(name))[1] = private.photo_folder());
