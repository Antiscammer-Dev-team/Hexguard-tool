-- Hexguard Founding 100: dedicated table (replaces 'founding:<guild_id>' rows in community_counters).
-- One row per server, so a server can claim only once. Deleted with the rest of a server's data.
create table if not exists public.founding_guilds (
  guild_id text primary key check (guild_id ~ '^[0-9]{17,20}$'),
  owner_id text check (owner_id is null or owner_id ~ '^[0-9]{17,20}$'),
  source text not null default 'claim' check (source in ('claim', 'grant', 'migration')),
  claimed_at timestamptz not null default now()
);
alter table public.founding_guilds enable row level security;
revoke all on public.founding_guilds from public, anon, authenticated;
grant all on public.founding_guilds to service_role;
-- If the old draft table existed with other columns, add the new ones.
alter table public.founding_guilds add column if not exists owner_id text;
alter table public.founding_guilds add column if not exists source text not null default 'claim';
alter table public.founding_guilds add column if not exists claimed_at timestamptz not null default now();
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'founding_guilds' and column_name = 'granted_by') then
    alter table public.founding_guilds alter column granted_by drop not null;
  end if;
end $$;

insert into public.founding_guilds (guild_id, owner_id, source, claimed_at)
select substr(counter_key, 10), null, 'migration', to_timestamp(counter_value::double precision)
from public.community_counters
where counter_key like 'founding:%' and substr(counter_key, 10) ~ '^[0-9]{17,20}$'
on conflict (guild_id) do nothing;
delete from public.community_counters where counter_key like 'founding:%';
