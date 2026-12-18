-- Hexguard v1.2 #10: opt-in threat network with appeals (DRAFT, NOT APPLIED; needs Marcos's yes)
-- Privacy: only Discord user IDs + reason category; no message content. Alert-only by default.
create table if not exists public.threat_network_settings (
  guild_id text primary key,
  share_enabled boolean not null default false,      -- server contributes confirmed bans
  receive_mode text not null default 'alert' check (receive_mode in ('off','alert','autoban')),
  min_reports integer not null default 2 check (min_reports between 1 and 10),
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.threat_reports (
  id bigint generated always as identity primary key,
  user_id text not null,
  guild_id text not null,
  category text not null check (category in ('nuke','raid','scam','compromised','other')),
  reported_by text not null,
  created_at timestamptz not null default now(),
  unique (user_id, guild_id)
);
create index if not exists threat_reports_user_idx on public.threat_reports (user_id);
create table if not exists public.threat_appeals (
  id bigint generated always as identity primary key,
  user_id text not null,
  message text not null check (char_length(message) <= 1000),
  status text not null default 'open' check (status in ('open','accepted','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text
);
alter table public.threat_network_settings enable row level security;
alter table public.threat_reports enable row level security;
alter table public.threat_appeals enable row level security;
-- No policies: only the service role (bot) can read/write.
grant select, insert, update, delete on public.threat_network_settings, public.threat_reports, public.threat_appeals to service_role;
grant usage, select on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
-- Down: drop table if exists public.threat_appeals, public.threat_reports, public.threat_network_settings;
