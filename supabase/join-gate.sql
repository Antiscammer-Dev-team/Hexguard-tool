create table if not exists public.join_gate_settings (
  guild_id text primary key,
  enabled boolean not null default false,
  pending_role_id text not null,
  verification_channel_id text not null,
  timeout_minutes integer not null default 30 check (timeout_minutes between 1 and 1440),
  kick_on_timeout boolean not null default false,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.join_gate_pending (
  guild_id text not null,
  user_id text not null,
  pending_since timestamptz not null default now(),
  alerted_at timestamptz,
  primary key (guild_id, user_id)
);

create index if not exists join_gate_pending_timeout_idx
  on public.join_gate_pending (pending_since);

alter table public.join_gate_settings enable row level security;
alter table public.join_gate_pending enable row level security;

revoke all on table public.join_gate_settings, public.join_gate_pending
  from public, anon, authenticated;
grant all on table public.join_gate_settings, public.join_gate_pending
  to service_role;
