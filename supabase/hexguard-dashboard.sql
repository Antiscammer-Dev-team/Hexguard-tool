-- Hexguard dashboard storage. Never expose the service_role key to the browser.
create table if not exists public.guild_settings (
  guild_id text primary key,
  guild_name text not null,
  log_channel_id text,
  modules jsonb not null default '{"roles":true,"channels":true,"settings":true,"bots":true,"webhooks":true}'::jsonb,
  audit_history_retention_days integer not null default 0 check (audit_history_retention_days in (0, 30, 90, 180, 365)),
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


-- Durable daily request counters only; no DM content or conversation history is stored.
create table if not exists public.dm_ai_usage (
  user_id text not null,
  usage_day date not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_day)
);
alter table public.dm_ai_usage enable row level security;
revoke all on public.dm_ai_usage from anon, authenticated;
grant all on public.dm_ai_usage to service_role;

create or replace function public.consume_dm_ai_quota(
  p_user_id text,
  p_usage_day date,
  p_limit integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  next_count integer;
begin
  insert into public.dm_ai_usage(user_id, usage_day, request_count)
  values (p_user_id, p_usage_day, 1)
  on conflict (user_id, usage_day)
  do update set request_count = public.dm_ai_usage.request_count + 1
  where public.dm_ai_usage.request_count < p_limit
  returning request_count into next_count;
  return next_count is not null;
end;
$$;
revoke all on function public.consume_dm_ai_quota(text, date, integer) from public, anon, authenticated;
grant execute on function public.consume_dm_ai_quota(text, date, integer) to service_role;
