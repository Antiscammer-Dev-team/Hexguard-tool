-- Hexguard Founding 100: optional dedicated table. DRAFT, NOT APPLIED.
-- Today the bot stores founding servers as rows 'founding:<guild_id>' in community_counters
-- (no migration needed). Apply this only after the owner approves, then migrate those rows.
create table if not exists public.founding_guilds (
  guild_id text primary key,
  granted_by text not null,
  granted_at timestamptz not null default now(),
  note text
);
alter table public.founding_guilds enable row level security;
revoke all on public.founding_guilds from public, anon, authenticated;
grant all on public.founding_guilds to service_role;
-- Copy existing rows (run once after creating the table):
-- insert into public.founding_guilds (guild_id, granted_by, granted_at)
-- select substr(counter_key, 10), 'migration', to_timestamp(counter_value)
-- from public.community_counters where counter_key like 'founding:%'
-- on conflict (guild_id) do nothing;
