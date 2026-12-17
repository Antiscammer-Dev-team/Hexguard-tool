-- Persist explicit adult-use and Google Gemini processing consent for the optional DM assistant.
-- Manual migration only. Review and execute in Supabase; never run from the bot or CI.
create table if not exists public.dm_ai_consents (
  user_id text primary key,
  adult_confirmed_at timestamptz not null,
  consented_at timestamptz not null,
  policy_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.dm_ai_consents enable row level security;
revoke all on public.dm_ai_consents from public, anon, authenticated;
grant all on public.dm_ai_consents to service_role;
