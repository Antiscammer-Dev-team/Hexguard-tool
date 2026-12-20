-- Allow compressed daily/incident snapshots up to 256 KiB.
-- Apply manually in Supabase SQL editor; the bot does not run migrations.
alter table public.guild_snapshots
  drop constraint if exists guild_snapshots_byte_size_check;

alter table public.guild_snapshots
  add constraint guild_snapshots_byte_size_check
  check (byte_size > 0 and byte_size <= 262144);
