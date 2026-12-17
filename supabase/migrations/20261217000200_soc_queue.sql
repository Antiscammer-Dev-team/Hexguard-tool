alter table public.tickets_settings
  add column if not exists soc_queue_channel_id text;

alter table public.tickets_cases
  add column if not exists queue_message_id text;

create index if not exists tickets_cases_soc_queue_idx
  on public.tickets_cases (guild_id, department_key, status, created_at desc)
  where department_key = 'report';
