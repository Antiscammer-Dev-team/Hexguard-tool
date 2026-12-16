-- Hexguard Anti-nuke alert configuration.
-- Manual migration only: do not execute this file from the bot or CI.
-- Alerts only. This schema does not store punishment or rollback actions.

create table if not exists public.antinuke_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  log_channel_id text,
  channel_delete_threshold integer not null default 3
    check (channel_delete_threshold between 1 and 100),
  role_delete_threshold integer not null default 3
    check (role_delete_threshold between 1 and 100),
  ban_kick_threshold integer not null default 5
    check (ban_kick_threshold between 1 and 100),
  window_seconds integer not null default 60
    check (window_seconds between 10 and 3600),
  cooldown_seconds integer not null default 60
    check (cooldown_seconds between 10 and 3600),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.antinuke_trusted_users (
  guild_id text not null,
  user_id text not null,
  created_at timestamptz not null default now(),
  primary key (guild_id, user_id)
);

create index if not exists antinuke_trusted_users_guild_idx
  on public.antinuke_trusted_users (guild_id);

alter table public.antinuke_settings enable row level security;
alter table public.antinuke_trusted_users enable row level security;

-- Backend-only access. The bot uses the Supabase service role on the server.
revoke all on public.antinuke_settings from public, anon, authenticated;
revoke all on public.antinuke_trusted_users from public, anon, authenticated;

grant all on public.antinuke_settings to service_role;
grant all on public.antinuke_trusted_users to service_role;
