-- Temporary guild modes (/panic and the 60-minute post-burst strict mode), persisted so a restart
-- still restores locked channels on time. Rows are deleted when the mode ends.
create table if not exists public.guild_temp_modes (
  guild_id text not null,
  kind text not null check (kind in ('panic', 'strict')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_by text not null,
  state jsonb not null default '{}'::jsonb,
  primary key (guild_id, kind)
);
alter table public.guild_temp_modes enable row level security;
revoke all on table public.guild_temp_modes from public, anon, authenticated;
grant all on table public.guild_temp_modes to service_role;
