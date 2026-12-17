-- Hexguard Ghost Ping configuration persistence.
-- Manual migration only: Quest reviews and executes SQL in Supabase.
-- Message and mention metadata remain process-memory-only; this table stores settings only.
create table if not exists public.ghost_ping_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  log_channel_id text,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.ghost_ping_settings enable row level security;
revoke all on public.ghost_ping_settings from public, anon, authenticated;
grant all on public.ghost_ping_settings to service_role;
