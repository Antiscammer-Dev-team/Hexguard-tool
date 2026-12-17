-- Hexguard Dashboard Security Presets.
-- Manual migration only. Apply after antinuke-actions.sql and raid-mode.sql.
-- Quest reviews and executes this migration in Supabase.
create table if not exists public.guild_security_presets (
  guild_id text primary key,
  active_preset text check (active_preset in ('watch', 'protect', 'bunker')),
  previous_preset text check (previous_preset in ('watch', 'protect', 'bunker')),
  previous_snapshot jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.guild_security_presets enable row level security;
revoke all on public.guild_security_presets from public, anon, authenticated;
grant all on public.guild_security_presets to service_role;

create or replace function public.apply_guild_security_preset(
  p_guild_id text,
  p_active_preset text,
  p_anti_nuke jsonb,
  p_raid jsonb,
  p_previous_preset text,
  p_previous_snapshot jsonb,
  p_updated_by text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_active_preset is not null and p_active_preset not in ('watch', 'protect', 'bunker') then
    raise exception 'Invalid active security preset';
  end if;
  if p_previous_preset is not null and p_previous_preset not in ('watch', 'protect', 'bunker') then
    raise exception 'Invalid previous security preset';
  end if;
  if p_guild_id is null or p_anti_nuke is null or p_raid is null then
    raise exception 'Guild and complete preset settings are required';
  end if;

  insert into public.antinuke_settings (
    guild_id, enabled, log_channel_id,
    channel_delete_threshold, channel_create_threshold,
    role_delete_threshold, role_create_threshold,
    ban_kick_threshold, window_seconds, cooldown_seconds,
    actions_enabled, dry_run, response_action, quarantine_role_id,
    timeout_minutes, updated_by, updated_at
  ) values (
    p_guild_id,
    coalesce((p_anti_nuke->>'enabled')::boolean, false),
    p_anti_nuke->>'logChannelId',
    coalesce((p_anti_nuke->>'channelDeleteThreshold')::integer, 3),
    coalesce((p_anti_nuke->>'channelCreateThreshold')::integer, 5),
    coalesce((p_anti_nuke->>'roleDeleteThreshold')::integer, 3),
    coalesce((p_anti_nuke->>'roleCreateThreshold')::integer, 5),
    coalesce((p_anti_nuke->>'banKickThreshold')::integer, 5),
    coalesce((p_anti_nuke->>'windowSeconds')::integer, 60),
    coalesce((p_anti_nuke->>'cooldownSeconds')::integer, 60),
    coalesce((p_anti_nuke->>'actionsEnabled')::boolean, false),
    coalesce((p_anti_nuke->>'dryRun')::boolean, true),
    coalesce(p_anti_nuke->>'responseAction', 'none'),
    p_anti_nuke->>'quarantineRoleId',
    coalesce((p_anti_nuke->>'timeoutMinutes')::integer, 60),
    p_updated_by,
    now()
  )
  on conflict (guild_id) do update set
    enabled = excluded.enabled,
    log_channel_id = excluded.log_channel_id,
    channel_delete_threshold = excluded.channel_delete_threshold,
    channel_create_threshold = excluded.channel_create_threshold,
    role_delete_threshold = excluded.role_delete_threshold,
    role_create_threshold = excluded.role_create_threshold,
    ban_kick_threshold = excluded.ban_kick_threshold,
    window_seconds = excluded.window_seconds,
    cooldown_seconds = excluded.cooldown_seconds,
    actions_enabled = excluded.actions_enabled,
    dry_run = excluded.dry_run,
    response_action = excluded.response_action,
    quarantine_role_id = excluded.quarantine_role_id,
    timeout_minutes = excluded.timeout_minutes,
    updated_by = excluded.updated_by,
    updated_at = now();

  insert into public.raid_settings (
    guild_id, enabled, join_threshold, window_seconds, min_account_age_days,
    auto_lockdown, new_account_action, log_channel_id, updated_by, updated_at
  ) values (
    p_guild_id,
    coalesce((p_raid->>'enabled')::boolean, false),
    coalesce((p_raid->>'joinThreshold')::integer, 8),
    coalesce((p_raid->>'windowSeconds')::integer, 10),
    coalesce((p_raid->>'minAccountAgeDays')::integer, 7),
    coalesce((p_raid->>'autoLockdown')::boolean, false),
    coalesce(p_raid->>'newAccountAction', 'alert_only'),
    p_raid->>'logChannelId',
    p_updated_by,
    now()
  )
  on conflict (guild_id) do update set
    enabled = excluded.enabled,
    join_threshold = excluded.join_threshold,
    window_seconds = excluded.window_seconds,
    min_account_age_days = excluded.min_account_age_days,
    auto_lockdown = excluded.auto_lockdown,
    new_account_action = excluded.new_account_action,
    log_channel_id = excluded.log_channel_id,
    updated_by = excluded.updated_by,
    updated_at = now();

  insert into public.guild_security_presets (
    guild_id, active_preset, previous_preset, previous_snapshot, updated_by, updated_at
  ) values (
    p_guild_id, p_active_preset, p_previous_preset, p_previous_snapshot, p_updated_by, now()
  )
  on conflict (guild_id) do update set
    active_preset = excluded.active_preset,
    previous_preset = excluded.previous_preset,
    previous_snapshot = excluded.previous_snapshot,
    updated_by = excluded.updated_by,
    updated_at = now();

  return jsonb_build_object(
    'guild_id', p_guild_id,
    'active_preset', p_active_preset,
    'previous_preset', p_previous_preset,
    'updated_at', now()
  );
end;
$$;

revoke all on function public.apply_guild_security_preset(text, text, jsonb, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_guild_security_preset(text, text, jsonb, jsonb, text, jsonb, text) to service_role;
