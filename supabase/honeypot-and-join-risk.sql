-- Honeypot (trap channel) settings and risk-gated Join Gate options. Additive only.
create table if not exists public.honeypot_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  channel_id text,
  action text not null default 'timeout' check (action in ('timeout', 'softban')),
  timeout_minutes integer not null default 60 check (timeout_minutes between 1 and 10080),
  updated_by text not null,
  updated_at timestamptz not null default now()
);
alter table public.honeypot_settings enable row level security;
revoke all on table public.honeypot_settings from public, anon, authenticated;
grant all on table public.honeypot_settings to service_role;

alter table public.join_gate_settings
  add column if not exists risk_only boolean not null default false,
  add column if not exists risk_threshold integer not null default 3 check (risk_threshold between 1 and 6),
  add column if not exists modal_challenge boolean not null default false;
