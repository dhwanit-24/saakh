-- The nightly backup (.github/workflows/backup.yml, the owner's yes on 2026-12-22) reads the live database through
-- the login saakh_backup. It can only READ: Saakh's tables, the photo list, and the Saakh accounts' sign-in rows
-- through private.backup_logins(). It can change nothing and call no other function.
-- This migration makes it without a password and unable to sign in; on the live project only, the owner gives it
-- LOGIN and a password by hand (never in a file).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'saakh_backup') then
    -- bypassrls: Saakh's tables have row-level security with no policies, so a plain reader would see no rows.
    create role saakh_backup nologin bypassrls;
  end if;
end $$;

grant usage on schema public, storage, private to saakh_backup;
grant select on all tables in schema public to saakh_backup;
grant select on all sequences in schema public to saakh_backup;
alter default privileges in schema public grant select on tables to saakh_backup;    -- tables added later are backed up too
alter default privileges in schema public grant select on sequences to saakh_backup;
grant select on storage.buckets, storage.objects to saakh_backup;

-- The sign-in rows of Saakh accounts (a restore needs them: every Saakh account is a sign-in with the same id).
-- Supabase doesn't let other logins read its sign-in tables directly, hence this one locked function.
create or replace function private.backup_logins()
returns table (id uuid, email text, is_anonymous boolean, created_at timestamptz, raw_app_meta_data jsonb,
               raw_user_meta_data jsonb, provider text, provider_id text, identity_data jsonb)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, u.is_anonymous, u.created_at, u.raw_app_meta_data, u.raw_user_meta_data,
         i.provider, i.provider_id, i.identity_data
  from auth.users u
  left join auth.identities i on i.user_id = u.id
  where exists (select 1 from public.app_users a where a.id = u.id)
  order by u.created_at, u.id
$$;
revoke execute on function private.backup_logins() from public, anon, authenticated;
grant execute on function private.backup_logins() to saakh_backup;
