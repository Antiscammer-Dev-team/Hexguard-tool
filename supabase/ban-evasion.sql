-- Hexguard: per-server ban-evasion signals (hashed, 90-day retention).
-- Idempotent. Run manually in the Hexguard Supabase SQL editor.
create table if not exists public.ban_evasion_signals (
  id bigint generated always as identity primary key,
  guild_id text not null,
  source_user_id text not null,
  kind text not null check (kind in ('ban', 'kick')),
  name_hash text,
  avatar_hash text,
  created_at timestamptz not null default now()
);

create index if not exists ban_evasion_signals_guild_idx
  on public.ban_evasion_signals (guild_id, created_at desc);
create index if not exists ban_evasion_signals_created_idx
  on public.ban_evasion_signals (created_at);

create table if not exists public.ban_evasion_settings (
  guild_id text primary key,
  auto_ban boolean not null default false,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

alter table public.ban_evasion_signals enable row level security;
alter table public.ban_evasion_settings enable row level security;
revoke all on table public.ban_evasion_signals, public.ban_evasion_settings
  from public, anon, authenticated;
grant all on table public.ban_evasion_signals, public.ban_evasion_settings to service_role;
