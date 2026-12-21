-- Hexguard: allow every dashboard action the app records in dashboard_change_history.
-- Idempotent. Run manually in the Hexguard Supabase SQL editor.
alter table public.dashboard_change_history
  drop constraint if exists dashboard_change_history_action_check;
alter table public.dashboard_change_history
  add constraint dashboard_change_history_action_check check (
    action in (
      'log_channel.updated',
      'module.toggled',
      'fix.applied',
      'fix.undone',
      'security_preset.applied',
      'security_preset.reverted',
      'antinuke.settings.updated',
      'tickets.settings.updated',
      'audit_history.retention.updated',
      'raid.enabled',
      'raid.disabled',
      'raid.lockdown.enabled',
      'raid.lockdown.disabled',
      'raid.message_protection.updated',
      'raid.automod.applied',
      'raid.automod.removed',
      'joingate.enabled',
      'joingate.disabled',
      'ghost_pings.enabled',
      'ghost_pings.disabled',
      'automod_phishing.applied',
      'automod_phishing.removed',
      'honeypot.enabled',
      'honeypot.disabled',
      'invite.approved',
      'invite.unapproved'
    )
  );
