alter table public.tickets_settings
  add column if not exists soc_queue_channel_id text;

alter table public.tickets_settings
  add column if not exists soc_queue_enabled boolean not null default false;

alter table public.tickets_settings
  add column if not exists soc_queue_panel_message_id text;

alter table public.tickets_cases
  add column if not exists queue_message_id text;

create index if not exists tickets_cases_soc_queue_idx
  on public.tickets_cases (guild_id, department_key, status, created_at desc)
  where department_key = 'report';

create index if not exists tickets_cases_soc_queue_retention_idx
  on public.tickets_cases (created_at)
  where queue_message_id is not null;

alter table public.tickets_settings enable row level security;
alter table public.tickets_cases enable row level security;

revoke all on table public.tickets_settings, public.tickets_cases
  from public, anon, authenticated;
grant all on table public.tickets_settings, public.tickets_cases
  to service_role;
