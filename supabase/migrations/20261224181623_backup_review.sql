-- Fixes from the independent review of the backup job (2026-12-22), and the nightly health numbers (2026-12-24).
-- Applied on the test project first.

-- 1. The backup login uses one connection at a time; at most 3, so a leaked password can't tie up the database.
--    (Like every login it can still make temporary tables and large objects; it can't change Saakh's data or call
--    Saakh's functions other than backup_logins and backup_health.)
alter role saakh_backup connection limit 3;

-- 2. Erasing a person notes the erased record's id (a random code, no personal details) in the admin log, so after
--    restoring an older backup the erasures made since can be repeated while the live admin log can still be read
--    (steps in docs/backup-restore.md; erasures made after the newest backup of a lost database are redone from
--    the original requests).
create or replace function public.admin_erase_person(p_person_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $function$
begin
  perform private.admin();
  delete from public.people where id = p_person_id;
  if not found then raise exception 'saakh:not_found'; end if;
  perform private.log_admin('person_erased', p_person_id::text, p_reason);
end $function$;

-- 3. Each night the backup also keeps a few health numbers for the owner's morning message (2026-12-24): sizes
--    against the free plan's limits, whether the nightly clean-up ran, and counts. No names or other personal details.
create or replace function private.backup_health() returns jsonb
language sql security definer set search_path = '' as $$
  with runs as (   -- the nightly clean-up's runs; 7 a week when all is well
    select r.status, r.start_time
    from cron.job_run_details r join cron.job j on j.jobid = r.jobid
    where j.jobname = 'saakh-daily-maintenance')
  select jsonb_build_object(
    'database_bytes', (select sum(pg_database_size(d.datname))::bigint from pg_catalog.pg_database d),  -- as Supabase counts it
    'photo_bytes', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o),
    'photo_files', (select count(*) from storage.objects),
    'cleanup_active', coalesce((select bool_or(active) from cron.job where jobname = 'saakh-daily-maintenance'), false),
    'cleanup_runs_7d', (select count(*) from runs where start_time > now() - interval '7 days'),
    'cleanup_ok_7d', (select count(*) from runs where start_time > now() - interval '7 days' and status = 'succeeded'),
    'cleanup_last_run', (select max(start_time) from runs),
    'lathis', (select count(*) from public.firms),
    'accounts', (select count(*) from public.app_users),
    'people', (select count(*) from public.people),
    'active_locks', (select count(*) from public.locks where is_locked))
$$;
revoke execute on function private.backup_health() from public, anon, authenticated;
grant execute on function private.backup_health() to saakh_backup;
