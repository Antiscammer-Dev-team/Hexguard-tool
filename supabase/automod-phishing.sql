create table if not exists public.automod_phishing_settings (
  guild_id text primary key,
  rule_ids jsonb not null default '[]'::jsonb,
  alert_channel_id text,
  action_mode text not null default 'block'
    check (action_mode in ('block', 'alert', 'block_and_alert')),
  enabled boolean not null default false,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

alter table public.automod_phishing_settings enable row level security;

revoke all on table public.automod_phishing_settings
  from public, anon, authenticated;
grant all on table public.automod_phishing_settings to service_role;
