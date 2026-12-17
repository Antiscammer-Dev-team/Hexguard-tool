-- Hexguard reversible playbooks. Manual migration: Quest reviews and executes this in Supabase.
-- Before-state snapshots are persisted before any Discord mutation. Undo is available for 30 days.
create table if not exists public.security_playbooks (
  id text primary key,
  guild_id text not null,
  playbook_key text not null check (playbook_key in ('contain-nuke', 'contain-raid', 'suspicious-bot')),
  tactic text not null check (tactic in ('permission-escalation', 'join-flood', 'rogue-bot')),
  actor_id text not null,
  target_id text,
  status text not null check (status in ('prepared', 'applying', 'applied', 'reverting', 'reverted', 'rolled_back', 'partial')),
  snapshot jsonb not null,
  applied_steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists security_playbooks_guild_created_idx
  on public.security_playbooks (guild_id, created_at desc);
create index if not exists security_playbooks_expiry_idx
  on public.security_playbooks (expires_at);
alter table public.security_playbooks enable row level security;
revoke all on public.security_playbooks from public, anon, authenticated;
grant all on public.security_playbooks to service_role;
