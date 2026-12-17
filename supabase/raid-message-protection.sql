-- Additive Raid message protection settings. Safe to apply more than once.
alter table public.raid_settings
  add column if not exists mention_raid_protection_enabled boolean not null default true,
  add column if not exists mention_total_limit integer not null default 5,
  add column if not exists message_flood_enabled boolean not null default true,
  add column if not exists message_flood_threshold integer not null default 6,
  add column if not exists message_flood_window_seconds integer not null default 5,
  add column if not exists repeated_message_threshold integer not null default 4,
  add column if not exists repeated_message_window_seconds integer not null default 10,
  add column if not exists webhook_spam_threshold integer not null default 6,
  add column if not exists webhook_spam_window_seconds integer not null default 5,
  add column if not exists message_flood_timeout_minutes integer not null default 10,
  add column if not exists webhook_spam_action text not null default 'delete-webhook';
