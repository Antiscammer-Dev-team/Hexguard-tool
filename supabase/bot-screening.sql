-- Hexguard Bot Screening. Manual migration: Quest reviews and executes this in Supabase.
-- Monitoring is opt-in; automatic role removal is disabled by default.
create table if not exists public.bot_screening_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  auto_quarantine boolean not null default false,
  ignore_owner_added boolean not null default true,
  log_channel_id text,
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists public.bot_screening_cases (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  bot_id text not null,
  added_by text,
  dangerous_permissions jsonb not null default '[]'::jsonb,
  role_ids jsonb not null default '[]'::jsonb,
  status text not null default 'alerted' check (status in ('alerted', 'pending', 'quarantined', 'approved', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bot_screening_cases_guild_created_idx on public.bot_screening_cases (guild_id, created_at desc);
create index if not exists bot_screening_cases_bot_idx on public.bot_screening_cases (bot_id, created_at desc);
alter table public.bot_screening_settings enable row level security;
alter table public.bot_screening_cases enable row level security;
revoke all on public.bot_screening_settings from public, anon, authenticated;
revoke all on public.bot_screening_cases from public, anon, authenticated;
grant all on public.bot_screening_settings to service_role;
grant all on public.bot_screening_cases to service_role;
