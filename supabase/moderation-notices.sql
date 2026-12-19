-- Safe moderation phase 2: reason DMs and appeals.
create table if not exists public.mod_settings (
  guild_id text primary key,
  dm_notices boolean not null default true,
  appeals boolean not null default true,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.mod_settings enable row level security;
revoke all on public.mod_settings from anon, authenticated;
grant all on public.mod_settings to service_role;

alter table public.mod_cases add column if not exists appeal_status text
  check (appeal_status in ('pending', 'accepted', 'denied'));
alter table public.mod_cases add column if not exists appealed_at timestamptz;
