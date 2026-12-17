-- Hexguard Raid Mode. Manual migration: Quest reviews and executes this in Supabase.
-- Monitoring is opt-in; all automatic actions are disabled by default.
create table if not exists public.raid_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  join_threshold integer not null default 8 check (join_threshold between 2 and 50),
  window_seconds integer not null default 10 check (window_seconds between 5 and 60),
  min_account_age_days integer not null default 7 check (min_account_age_days between 0 and 365),
  auto_lockdown boolean not null default false,
  new_account_action text not null default 'alert_only' check (new_account_action in ('alert_only', 'timeout')),
  log_channel_id text,
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists public.raid_lockdowns (
  guild_id text primary key,
  expires_at timestamptz not null,
  channel_overwrites jsonb not null default '[]'::jsonb,
  invites_were_disabled boolean not null default false,
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  restored_at timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.raid_events (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  member_id text,
  actor_id text,
  created_at timestamptz not null default now()
);
create index if not exists raid_events_guild_created_idx on public.raid_events (guild_id, created_at desc);
create index if not exists raid_lockdowns_active_expiry_idx on public.raid_lockdowns (active, expires_at);
alter table public.raid_settings enable row level security;
alter table public.raid_lockdowns enable row level security;
alter table public.raid_events enable row level security;
revoke all on public.raid_settings from public, anon, authenticated;
revoke all on public.raid_lockdowns from public, anon, authenticated;
revoke all on public.raid_events from public, anon, authenticated;
grant all on public.raid_settings to service_role;
grant all on public.raid_lockdowns to service_role;
grant all on public.raid_events to service_role;

-- Move historical member IDs out of JSON so self-service erasure can pseudonymize them safely.
alter table public.raid_events add column if not exists member_id text;
update public.raid_events
set member_id = details->>'memberId',
    details = details - 'memberId'
where member_id is null and details ? 'memberId';
create index if not exists raid_events_member_id_idx on public.raid_events (member_id);
