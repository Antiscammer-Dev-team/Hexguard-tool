-- Hexguard Anti-nuke per-server counter baselines.
-- Manual migration only: Quest reviews and executes SQL in Supabase.
-- Stores aggregate event counts only; no executor, target, or member identifiers.

create table if not exists public.antinuke_counter_samples (
  guild_id text not null,
  event_kind text not null check (
    event_kind in (
      'channel-delete',
      'channel-create',
      'role-delete',
      'role-create',
      'ban-kick',
      'bot-add',
      'webhook-create',
      'administrator-grant',
      'dangerous-permission-grant'
    )
  ),
  bucket_start timestamptz not null,
  event_count integer not null default 1 check (event_count between 1 and 100000),
  updated_at timestamptz not null default now(),
  primary key (guild_id, event_kind, bucket_start)
);

create index if not exists antinuke_counter_samples_guild_kind_bucket_idx
  on public.antinuke_counter_samples (guild_id, event_kind, bucket_start desc);

alter table public.antinuke_counter_samples enable row level security;
revoke all on public.antinuke_counter_samples from public, anon, authenticated;
grant all on public.antinuke_counter_samples to service_role;

create or replace function public.record_antinuke_counter_sample(
  p_guild_id text,
  p_event_kind text,
  p_bucket_start timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_event_kind not in (
    'channel-delete',
    'channel-create',
    'role-delete',
    'role-create',
    'ban-kick',
    'bot-add',
    'webhook-create',
    'administrator-grant',
    'dangerous-permission-grant'
  ) then
    raise exception 'Unsupported Anti-nuke event kind';
  end if;

  insert into public.antinuke_counter_samples as sample (
    guild_id, event_kind, bucket_start, event_count, updated_at
  )
  values (
    p_guild_id, p_event_kind, date_trunc('minute', p_bucket_start), 1, now()
  )
  on conflict (guild_id, event_kind, bucket_start)
  do update set
    event_count = least(sample.event_count + 1, 100000),
    updated_at = now();
end;
$$;

create or replace function public.get_antinuke_counter_baselines(
  p_guild_id text,
  p_since timestamptz default now() - interval '30 days'
)
returns table (
  event_kind text,
  sample_buckets bigint,
  average_events_per_minute numeric,
  stddev_events_per_minute numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with stats as (
    select
      samples.event_kind,
      count(*)::bigint as sample_buckets,
      min(samples.bucket_start) as first_bucket,
      sum(samples.event_count::numeric) as total_events,
      sum(samples.event_count::numeric * samples.event_count::numeric) as total_squared
    from public.antinuke_counter_samples as samples
    where samples.guild_id = p_guild_id
      and samples.bucket_start >= greatest(p_since, now() - interval '30 days')
      and samples.event_kind in (
        'channel-delete',
        'channel-create',
        'role-delete',
        'role-create',
        'ban-kick'
      )
    group by samples.event_kind
    having count(*) >= 20
  ),
  rates as (
    select
      stats.*,
      greatest(
        1,
        floor(extract(epoch from (now() - stats.first_bucket)) / 60) + 1
      )::numeric as observed_minutes
    from stats
  )
  select
    rates.event_kind,
    rates.sample_buckets,
    round(rates.total_events / rates.observed_minutes, 4),
    round(
      sqrt(
        greatest(
          0,
          rates.total_squared / rates.observed_minutes
            - power(rates.total_events / rates.observed_minutes, 2)
        )
      ),
      4
    )
  from rates;
$$;

revoke all on function public.record_antinuke_counter_sample(text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.get_antinuke_counter_baselines(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_antinuke_counter_sample(text, text, timestamptz)
  to service_role;
grant execute on function public.get_antinuke_counter_baselines(text, timestamptz)
  to service_role;
