-- Hexguard v0.6 tactic labels.
-- Manual migration only: Quest reviews and executes SQL in Supabase.
-- Labels are descriptive security metadata; they never trigger automated actions.

alter table public.antinuke_cases
  add column if not exists tactic text not null default 'other';
alter table public.raid_events
  add column if not exists tactic text not null default 'other';
alter table public.bot_screening_cases
  add column if not exists tactic text not null default 'rogue-bot';

update public.antinuke_cases
set tactic = case event_kind
  when 'channel-delete' then 'mass-delete'
  when 'role-delete' then 'mass-delete'
  when 'channel-create' then 'mass-create'
  when 'role-create' then 'mass-create'
  when 'ban-kick' then 'mass-ban-kick'
  when 'administrator-grant' then 'permission-escalation'
  when 'dangerous-permission-grant' then 'permission-escalation'
  when 'webhook-create' then 'webhook-abuse'
  when 'bot-add' then 'rogue-bot'
  else 'other'
end
where tactic = 'other';

update public.raid_events
set tactic = case event_type
  when 'raid.join_burst' then 'join-flood'
  when 'raid.new_account' then 'new-account-risk'
  else 'other'
end
where tactic = 'other';

update public.bot_screening_cases
set tactic = 'rogue-bot'
where tactic is distinct from 'rogue-bot';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'antinuke_cases_tactic_check') then
    alter table public.antinuke_cases
      add constraint antinuke_cases_tactic_check
      check (tactic in ('mass-delete', 'mass-create', 'mass-ban-kick', 'permission-escalation', 'webhook-abuse', 'join-flood', 'new-account-risk', 'rogue-bot', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'raid_events_tactic_check') then
    alter table public.raid_events
      add constraint raid_events_tactic_check
      check (tactic in ('mass-delete', 'mass-create', 'mass-ban-kick', 'permission-escalation', 'webhook-abuse', 'join-flood', 'new-account-risk', 'rogue-bot', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bot_screening_cases_tactic_check') then
    alter table public.bot_screening_cases
      add constraint bot_screening_cases_tactic_check
      check (tactic = 'rogue-bot');
  end if;
end $$;

create index if not exists antinuke_cases_guild_tactic_created_idx
  on public.antinuke_cases (guild_id, tactic, created_at desc);
create index if not exists raid_events_guild_tactic_created_idx
  on public.raid_events (guild_id, tactic, created_at desc);
create index if not exists bot_screening_cases_guild_tactic_created_idx
  on public.bot_screening_cases (guild_id, tactic, created_at desc);
