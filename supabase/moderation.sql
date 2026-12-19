-- Safe moderation: mod roles and numbered moderation cases (purged after 90 days).
create table if not exists public.mod_roles (
  guild_id text not null,
  role_id text not null,
  added_by text,
  created_at timestamptz not null default now(),
  primary key (guild_id, role_id)
);

create table if not exists public.mod_cases (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  case_number integer not null,
  kind text not null check (kind in ('ban', 'kick', 'timeout', 'unban', 'untimeout')),
  target_id text not null,
  moderator_id text not null,
  reason text,
  notes jsonb not null default '[]'::jsonb,
  expires_at timestamptz,
  expired_at timestamptz,
  dm_status text,
  created_at timestamptz not null default now(),
  unique (guild_id, case_number)
);

create index if not exists mod_cases_guild_target_idx on public.mod_cases (guild_id, target_id, created_at desc);
create index if not exists mod_cases_expiry_idx on public.mod_cases (expires_at) where expires_at is not null and expired_at is null;
create index if not exists mod_cases_created_idx on public.mod_cases (created_at);

-- Per-server case numbers: 1, 2, 3… assigned atomically on insert.
create or replace function public.assign_mod_case_number() returns trigger
language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtext('mod_cases:' || new.guild_id));
  select coalesce(max(case_number), 0) + 1 into new.case_number
    from public.mod_cases where guild_id = new.guild_id;
  return new;
end $$;

drop trigger if exists mod_cases_number on public.mod_cases;
create trigger mod_cases_number before insert on public.mod_cases
  for each row execute function public.assign_mod_case_number();

alter table public.mod_roles enable row level security;
alter table public.mod_cases enable row level security;
revoke all on public.mod_roles from anon, authenticated;
revoke all on public.mod_cases from anon, authenticated;
grant all on public.mod_roles to service_role;
grant all on public.mod_cases to service_role;
