-- Reverts supabase/ban-evasion.sql. Drops only the two new ban-evasion tables.
drop table if exists public.ban_evasion_signals;
drop table if exists public.ban_evasion_settings;
