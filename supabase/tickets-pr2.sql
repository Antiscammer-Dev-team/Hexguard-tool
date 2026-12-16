-- Hexguard security tickets — PR 2 migration
-- Apply manually after reviewing. CI and the bot never execute this file.

alter table public.tickets_departments
  add column if not exists status text not null default 'open';

alter table public.tickets_departments
  add column if not exists status_message_id text;

alter table public.tickets_departments
  drop constraint if exists tickets_departments_status_check;

alter table public.tickets_departments
  add constraint tickets_departments_status_check
  check (status in ('open', 'paused'));

-- tickets_settings.decisions_channel_id and tickets_transcripts already exist
-- in the PR 1 schema; this migration does not recreate or modify them.
