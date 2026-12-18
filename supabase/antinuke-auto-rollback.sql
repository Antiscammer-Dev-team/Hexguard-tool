-- Automatic post-incident rollback mode. Additive and safe for existing guilds.
alter table public.antinuke_settings
  add column if not exists rollback_mode text not null default 'cleanup_and_restore';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.antinuke_settings'::regclass
      and conname = 'antinuke_settings_rollback_mode_check'
  ) then
    alter table public.antinuke_settings
      add constraint antinuke_settings_rollback_mode_check
      check (rollback_mode in ('off', 'cleanup', 'cleanup_and_restore'));
  end if;
end $$;
