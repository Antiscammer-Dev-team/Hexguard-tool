-- Hexguard Pro scaffolding: guilds with an active Discord entitlement.
-- Manual migration only. Review and execute in Supabase; never run from the bot or CI.
-- Idempotent: safe to run more than once.
create table if not exists public.premium_guilds (
  guild_id text primary key,
  sku_id text not null,
  ends_at timestamptz,
  source text not null default 'discord'
    check (source in ('discord', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists premium_guilds_ends_at_idx on public.premium_guilds (ends_at);

alter table public.premium_guilds enable row level security;
revoke all on public.premium_guilds from public, anon, authenticated;
grant all on public.premium_guilds to service_role;
