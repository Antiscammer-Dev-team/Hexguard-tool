-- Hexguard dashboard storage. Never expose the service_role key to the browser.
create table if not exists public.guild_settings (
  guild_id text primary key,
  guild_name text not null,
  log_channel_id text,
  modules jsonb not null default '{"roles":true,"channels":true,"settings":true,"bots":true,"webhooks":true}'::jsonb,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.audit_history (
  id bigint generated always as identity primary key,
  guild_id text not null,
  guild_name text not null,
  score integer not null check (score between 0 and 100),
  findings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_history_guild_created_idx on public.audit_history (guild_id, created_at desc);
alter table public.guild_settings enable row level security;
alter table public.audit_history enable row level security;
revoke all on public.guild_settings, public.audit_history from anon, authenticated;
grant all on public.guild_settings, public.audit_history to service_role;
grant usage, select on sequence public.audit_history_id_seq to service_role;
