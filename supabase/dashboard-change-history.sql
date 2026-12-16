-- Hexguard dashboard change history.
-- Run this file manually in Supabase SQL Editor. This migration is not applied by the app.
create table if not exists public.dashboard_change_history (
  id bigint generated always as identity primary key,
  guild_id text not null,
  actor_id text not null,
  actor_username text not null,
  action text not null check (
    action in (
      'log_channel.updated',
      'module.toggled',
      'fix.applied',
      'fix.undone'
    )
  ),
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists dashboard_change_history_guild_created_idx
  on public.dashboard_change_history (guild_id, created_at desc);

alter table public.dashboard_change_history enable row level security;
revoke all on public.dashboard_change_history from anon, authenticated;
grant all on public.dashboard_change_history to service_role;
grant usage, select on sequence public.dashboard_change_history_id_seq to service_role;

comment on table public.dashboard_change_history is
  'Server dashboard changes with Discord actor identity; access is server-side through service_role only.';
