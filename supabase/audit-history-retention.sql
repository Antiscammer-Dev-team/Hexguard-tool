-- Configurable audit-history retention. Run in the Supabase SQL editor.
-- 0 disables automatic expiry; manual deletion remains available in the dashboard.
alter table public.guild_settings
  add column if not exists audit_history_retention_days integer not null default 0;

update public.guild_settings
set audit_history_retention_days = 0
where audit_history_retention_days not in (0, 30, 90, 180, 365);

alter table public.guild_settings
  alter column audit_history_retention_days set default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'guild_settings_audit_history_retention_days_check'
      and conrelid = 'public.guild_settings'::regclass
  ) then
    alter table public.guild_settings
      add constraint guild_settings_audit_history_retention_days_check
      check (audit_history_retention_days in (0, 30, 90, 180, 365));
  end if;
end
$$;

create index if not exists audit_history_guild_created_idx
  on public.audit_history (guild_id, created_at desc);

alter table public.guild_settings enable row level security;
alter table public.audit_history enable row level security;
revoke all on public.guild_settings, public.audit_history from anon, authenticated;
grant all on public.guild_settings, public.audit_history to service_role;
