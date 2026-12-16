-- Community role automation. Apply manually after review; never executed by the bot or CI.
-- The counter and membership ledger are backend-only and protected by RLS.

create table if not exists public.community_counters (
  counter_key text primary key,
  counter_value bigint not null default 0 check (counter_value >= 0),
  updated_at timestamptz not null default now()
);

insert into public.community_counters (counter_key, counter_value)
values ('early_supporter', 0)
on conflict (counter_key) do nothing;

create table if not exists public.community_early_supporters (
  user_id text primary key,
  assigned_at timestamptz not null default now()
);

alter table public.community_counters enable row level security;
alter table public.community_early_supporters enable row level security;

revoke all on public.community_counters from anon, authenticated;
revoke all on public.community_early_supporters from anon, authenticated;
grant all on public.community_counters to service_role;
grant all on public.community_early_supporters to service_role;

create or replace function public.claim_early_supporter_slot(p_user_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count bigint;
begin
  if p_user_id is null or length(trim(p_user_id)) = 0 then
    raise exception 'p_user_id is required';
  end if;

  -- Serialize claims through the singleton counter row.
  select counter_value into current_count
  from public.community_counters
  where counter_key = 'early_supporter'
  for update;

  if not found then
    raise exception 'early_supporter counter is not initialized';
  end if;

  if exists (
    select 1 from public.community_early_supporters
    where user_id = p_user_id
  ) then
    return true;
  end if;

  if current_count >= 1500 then
    return false;
  end if;

  insert into public.community_early_supporters (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  if not found then
    return true;
  end if;

  update public.community_counters
  set counter_value = counter_value + 1,
      updated_at = now()
  where counter_key = 'early_supporter';

  return true;
end;
$$;

revoke all on function public.claim_early_supporter_slot(text) from public, anon, authenticated;
grant execute on function public.claim_early_supporter_slot(text) to service_role;
