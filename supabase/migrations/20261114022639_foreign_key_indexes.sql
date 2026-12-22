-- Performance check: indexes on foreign keys, so removing a firm (which deletes its rows) stays fast as data grows.
create index if not exists lock_history_firm_id_idx on public.lock_history (firm_id);
create index if not exists lookup_log_firm_id_idx on public.lookup_log (firm_id);
create index if not exists people_added_by_firm_idx on public.people (added_by_firm);
create index if not exists staff_codes_firm_id_idx on public.staff_codes (firm_id);
