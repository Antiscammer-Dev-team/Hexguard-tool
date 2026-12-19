-- 2026-12-19 (Grok audit 3, approved by the owner)
-- 1) Threat network removed: drop its tables (this also purges all stored reports/appeals).
drop table if exists public.threat_appeals;
drop table if exists public.threat_reports;
drop table if exists public.threat_network_settings;

-- 2) Servers Hexguard left: data is purged automatically 14 days later.
create table if not exists public.guild_departures (
  guild_id text primary key,
  left_at timestamptz not null default now()
);
alter table public.guild_departures enable row level security;
revoke all on public.guild_departures from anon, authenticated;
grant all on public.guild_departures to service_role;
create index if not exists guild_departures_left_at_idx on public.guild_departures (left_at);

-- 3) Bounded audit-history retention: legacy "keep forever"/180/365 settings become 90 days.
update public.guild_settings
  set audit_history_retention_days = 90
  where audit_history_retention_days is null or audit_history_retention_days not in (30, 90);
alter table public.guild_settings alter column audit_history_retention_days set default 90;
