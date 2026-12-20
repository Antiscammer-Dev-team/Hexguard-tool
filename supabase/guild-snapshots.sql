-- Hexguard v1.0 · daily structure-only snapshots
-- Idempotent. Quest must review and execute this migration; it is not run by the bot.

create table if not exists public.guild_snapshot_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.guild_snapshots (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  snapshot jsonb not null,
  byte_size integer not null check (byte_size > 0 and byte_size <= 262144),
  created_at timestamptz not null default now()
);

create index if not exists guild_snapshots_guild_created_idx
  on public.guild_snapshots (guild_id, created_at desc);

alter table public.guild_snapshot_settings enable row level security;
alter table public.guild_snapshots enable row level security;

revoke all on table public.guild_snapshot_settings, public.guild_snapshots
  from public, anon, authenticated;
grant all on table public.guild_snapshot_settings, public.guild_snapshots
  to service_role;
