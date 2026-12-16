-- Hexguard security tickets — PR 1 core schema
-- Apply manually after review. This file is intentionally NOT executed by CI or the bot.

create sequence if not exists public.tickets_case_number_seq
  as bigint
  start with 1
  increment by 1
  no minvalue
  no maxvalue
  cache 1;

create table if not exists public.tickets_settings (
  guild_id text primary key,
  staff_role_ids text[] not null default '{}',
  -- Cooldowns are expressed in seconds and keyed by department (appeal/report/support).
  cooldowns jsonb not null default '{"appeal": 0}'::jsonb,
  decisions_channel_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tickets_departments (
  id bigint generated always as identity primary key,
  guild_id text not null,
  department_key text not null check (department_key in ('appeal', 'report', 'support')),
  panel_channel_id text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (guild_id, department_key)
);

create table if not exists public.tickets_cases (
  id bigint generated always as identity primary key,
  case_number text not null unique default (
    'HG-' || lpad(nextval('public.tickets_case_number_seq')::text, 5, '0')
  ),
  guild_id text not null,
  department_key text not null check (department_key in ('appeal', 'report', 'support')),
  user_id text not null,
  username text not null,
  subject text not null,
  details text not null,
  status text not null default 'open'
    check (status in ('open', 'claimed', 'closed', 'approved', 'denied', 'error')),
  thread_id text,
  assigned_staff_id text,
  decision_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists tickets_cases_guild_status_idx
  on public.tickets_cases (guild_id, status, created_at desc);
create index if not exists tickets_cases_user_department_idx
  on public.tickets_cases (guild_id, user_id, department_key, created_at desc);

-- Prevent concurrent submissions from creating duplicate active cases.
create unique index if not exists tickets_cases_one_active_per_department_idx
  on public.tickets_cases (guild_id, user_id, department_key)
  where status in ('open', 'claimed');
create index if not exists tickets_cases_thread_idx
  on public.tickets_cases (thread_id)
  where thread_id is not null;

create table if not exists public.tickets_transcripts (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.tickets_cases(id) on delete cascade,
  content text not null,
  message_count integer not null default 0 check (message_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists tickets_transcripts_case_idx
  on public.tickets_transcripts (case_id, created_at desc);

alter table public.tickets_settings enable row level security;
alter table public.tickets_departments enable row level security;
alter table public.tickets_cases enable row level security;
alter table public.tickets_transcripts enable row level security;

-- Backend-only access. Explicitly remove client-role grants, then allow the bot service role.
revoke all on public.tickets_settings from anon, authenticated;
revoke all on public.tickets_departments from anon, authenticated;
revoke all on public.tickets_cases from anon, authenticated;
revoke all on public.tickets_transcripts from anon, authenticated;
revoke all on sequence public.tickets_case_number_seq from anon, authenticated;
revoke all on sequence public.tickets_departments_id_seq from anon, authenticated;
revoke all on sequence public.tickets_cases_id_seq from anon, authenticated;
revoke all on sequence public.tickets_transcripts_id_seq from anon, authenticated;

grant all on public.tickets_settings to service_role;
grant all on public.tickets_departments to service_role;
grant all on public.tickets_cases to service_role;
grant all on public.tickets_transcripts to service_role;
grant usage, select on sequence
  public.tickets_case_number_seq,
  public.tickets_departments_id_seq,
  public.tickets_cases_id_seq,
  public.tickets_transcripts_id_seq
to service_role;
