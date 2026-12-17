-- Hexguard privacy deletion hardening.
-- Manual migration only: Quest reviews and executes SQL in Supabase; the bot and CI never run it.
-- Preserve Anti-nuke security evidence for up to 90 days. The bot purges expired
-- cases on startup and hourly; this index keeps that bounded cleanup efficient.
create index if not exists antinuke_cases_created_at_retention_idx
  on public.antinuke_cases (created_at);

-- Self-service erasure pseudonymizes dashboard actors without deleting the
-- server's audit trail. actor_id uses the stable pseudonym 'deleted-user'.
alter table public.dashboard_change_history
  alter column actor_username drop not null;

alter table public.dashboard_change_history enable row level security;
revoke all on public.dashboard_change_history from anon, authenticated;
grant all on public.dashboard_change_history to service_role;
