-- Hexguard Anti-nuke actions and case reports.
-- Manual migration only. Quest reviews and executes this migration in Supabase.
-- Safe defaults: actions are disabled and dry-run is enabled.

alter table public.antinuke_settings
  add column if not exists channel_create_threshold integer not null default 5
    check (channel_create_threshold between 1 and 100),
  add column if not exists role_create_threshold integer not null default 5
    check (role_create_threshold between 1 and 100),
  add column if not exists actions_enabled boolean not null default false,
  add column if not exists dry_run boolean not null default true,
  add column if not exists response_action text not null default 'none'
    check (response_action in ('none', 'remove-roles', 'quarantine', 'timeout', 'kick', 'ban')),
  add column if not exists quarantine_role_id text,
  add column if not exists timeout_minutes integer not null default 60
    check (timeout_minutes between 1 and 40320);

create table if not exists public.antinuke_trusted_roles (
  guild_id text not null,
  role_id text not null,
  created_at timestamptz not null default now(),
  primary key (guild_id, role_id)
);

create index if not exists antinuke_trusted_roles_guild_idx
  on public.antinuke_trusted_roles (guild_id);

create table if not exists public.antinuke_cases (
  id uuid primary key default gen_random_uuid(),
  case_number bigint generated always as identity unique,
  guild_id text not null,
  executor_id text not null,
  target_id text,
  event_kind text not null,
  event_count integer not null check (event_count >= 1),
  threshold integer not null check (threshold >= 1),
  window_seconds integer not null check (window_seconds between 1 and 3600),
  severity text not null default 'S4' check (severity in ('S1', 'S2', 'S3', 'S4')),
  reminded_at timestamptz,
  action text not null default 'none',
  action_status text not null default 'disabled'
    check (action_status in ('disabled', 'dry-run', 'skipped', 'blocked', 'pending', 'applied', 'reverted')),
  action_reason text not null default '',
  dry_run boolean not null default true,
  undo_data jsonb,
  owner_response text not null default 'pending'
    check (owner_response in ('pending', 'confirmed', 'not-recognized')),
  owner_responded_by text,
  owner_responded_at timestamptz,
  reverted_by text,
  reverted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.antinuke_cases
  add column if not exists severity text not null default 'S4'
    check (severity in ('S1', 'S2', 'S3', 'S4')),
  add column if not exists reminded_at timestamptz;

create index if not exists antinuke_cases_guild_created_idx
  on public.antinuke_cases (guild_id, created_at desc);
create index if not exists antinuke_cases_executor_created_idx
  on public.antinuke_cases (guild_id, executor_id, created_at desc);

alter table public.antinuke_trusted_roles enable row level security;
alter table public.antinuke_cases enable row level security;

revoke all on public.antinuke_trusted_roles from public, anon, authenticated;
revoke all on public.antinuke_cases from public, anon, authenticated;
grant all on public.antinuke_trusted_roles to service_role;
grant all on public.antinuke_cases to service_role;

-- Temporary trusted-user entries expire automatically when settings are read.
alter table public.antinuke_trusted_users add column if not exists expires_at timestamptz;
