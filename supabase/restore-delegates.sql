-- Hexguard: owner-delegated trusted admins who may apply restores/undo. Idempotent.
create table if not exists public.restore_delegates (
  guild_id text not null,
  user_id text not null,
  granted_by text not null,
  granted_at timestamptz not null default now(),
  primary key (guild_id, user_id)
);
alter table public.restore_delegates enable row level security;
revoke all on table public.restore_delegates from public, anon, authenticated;
grant all on table public.restore_delegates to service_role;
