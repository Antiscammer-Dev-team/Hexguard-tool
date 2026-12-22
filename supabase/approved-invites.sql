-- Permanent invites approved in the dashboard's Security overview. Additive only.
-- Run manually in the Hexguard Supabase SQL editor, together with the updated
-- dashboard-change-history-actions.sql.
create table if not exists public.approved_invites (
  guild_id text not null,
  code text not null,
  created_at timestamptz not null default now(),
  primary key (guild_id, code)
);
alter table public.approved_invites enable row level security;
revoke all on table public.approved_invites from public, anon, authenticated;
grant all on table public.approved_invites to service_role;
