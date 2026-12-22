-- Saakh schema. Every table is closed to the apps: RLS on, no policies, no grants.
-- The apps only call the functions in 20261112000002_functions.sql.

create extension if not exists pg_trgm with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.firm_status as enum ('waiting', 'active', 'payment_due', 'unpaid', 'removed', 'rejected');
create type public.user_kind as enum ('master', 'staff', 'admin');
create type public.unlock_reason as enum ('paid_settled', 'added_by_mistake', 'other');
create type public.lock_event as enum ('locked', 'unlocked');

create table public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 100),
  owner_name text not null check (char_length(owner_name) between 2 and 100),
  location text not null check (char_length(location) between 2 and 100),
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  photo_path text,
  status public.firm_status not null default 'waiting',
  reject_reason text check (char_length(reject_reason) <= 300),
  paid_until date,
  terms_version int not null,
  terms_accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.app_users (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 100),
  email text,
  firm_id uuid references public.firms (id) on delete cascade,
  kind public.user_kind not null,
  created_at timestamptz not null default now(),
  check ((kind = 'admin') = (firm_id is null))
);
create index on public.app_users (firm_id);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  name text not null check (char_length(name) between 2 and 100),
  gst text unique check (gst ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  -- Only the last 4 Aadhaar digits, ever (plan §2, §8).
  aadhaar_last4 text check (aadhaar_last4 ~ '^[0-9]{4}$'),
  added_by_firm uuid references public.firms (id) on delete set null,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index people_name_trgm on public.people using gin (name extensions.gin_trgm_ops);
create index on public.people (aadhaar_last4);

create table public.locks (
  firm_id uuid not null references public.firms (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  is_locked boolean not null default true,
  note text check (char_length(note) <= 300),
  unlock_reason public.unlock_reason,
  locked_at timestamptz not null default now(),
  unlocked_at timestamptz,
  -- Hidden from other firms: "added by mistake" unlocks and admin hides.
  hidden boolean not null default false,
  primary key (firm_id, person_id)
);
create index on public.locks (person_id);

create table public.lock_history (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  event public.lock_event not null,
  reason public.unlock_reason,
  by_user uuid,
  at timestamptz not null default now()
);
create index on public.lock_history (person_id, at desc);

-- History is permanent: no row is ever changed. Rows go only when a firm or person is erased.
create function private.forbid_update() returns trigger language plpgsql as $$
begin
  raise exception 'saakh:history_is_permanent';
end $$;
create trigger lock_history_no_update before update on public.lock_history
  for each row execute function private.forbid_update();

create table public.search_log (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  firm_id uuid,
  query text not null,
  results int not null,
  at timestamptz not null default now()
);
create index on public.search_log (user_id, at desc);
create index on public.search_log (at);

-- Opened person pages, for the hourly limit. Kept 2 days.
create table public.person_views (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  person_id uuid not null,
  at timestamptz not null default now()
);
create index on public.person_views (user_id, at desc);

-- "Checked by N firms this month": one row per firm per person per month.
create table public.lookup_log (
  firm_id uuid not null references public.firms (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  month date not null,
  primary key (person_id, month, firm_id)
);

create table public.staff_codes (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms (id) on delete cascade,
  code text not null check (code ~ '^[0-9]{6}$'),
  created_by uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid
);
create index on public.staff_codes (code) where used_at is null;

-- Failed staff-code attempts, to stop guessing.
create table public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  at timestamptz not null default now()
);
create index on public.join_attempts (at);

create table public.admin_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  action text not null,
  target text,
  reason text,
  at timestamptz not null default now()
);

create table public.settings (
  key text primary key,
  value jsonb not null
);

insert into public.settings (key, value) values
  ('page_open_limit_per_hour', '100'),
  ('typed_search_limit_per_hour', '1000'),
  ('membership_price_inr', '1000'),
  ('payment_whatsapp', '""'),
  ('payment_message', '"Hi, I''d like to renew the Saakh membership for {firm} ({phone})."'),
  ('support_contacts', '[]'),
  ('terms_version', '1'),
  ('app_latest_version', '"1.0.0"'),
  ('app_download_url', '""');

-- Close every table to the apps.
do $$
declare t text;
begin
  foreach t in array array['firms','app_users','people','locks','lock_history','search_log',
    'person_views','lookup_log','staff_codes','join_attempts','admin_log','settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;
