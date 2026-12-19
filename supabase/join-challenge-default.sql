-- The question challenge is on by default (as /joingate on documents). Rows that existed
-- before the column was added got false; nobody had chosen that, so turn it on.
alter table public.join_gate_settings alter column modal_challenge set default true;
update public.join_gate_settings set modal_challenge = true where modal_challenge = false;
