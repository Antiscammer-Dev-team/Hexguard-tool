# Automatic post-incident rollback

Automatic rollback is part of Anti-nuke and runs only after an actual response action returns `applied`. It never runs in dry-run or Anti-nuke test mode.

## Configure

Apply `supabase/antinuke-auto-rollback.sql` manually in the Supabase SQL editor. It adds `rollback_mode` to `antinuke_settings` without changing existing rows:

- `off`: do not clean or restore incident resources.
- `cleanup`: remove resources created by the attributed actor inside the incident window.
- `cleanup_and_restore`: cleanup plus targeted restoration from the latest stored pre-incident structure snapshot.

The default is `cleanup_and_restore`. If the column is not installed, runtime settings use that default; the dashboard can still load legacy settings, but saving the mode requires the migration. The dashboard's Anti-nuke section and `/antinuke rollback-mode` can change the mode.

## Attribution and safety

The planner accepts only audit-log entries whose `executorId` exactly matches the incident actor and whose timestamp falls inside the configured incident window. It deduplicates resource IDs. Unattributed, out-of-window, or ambiguous resources are never selected.

Cleanup is sequential and rate-limit-conscious. Channel and role deletion checks Discord permissions and role hierarchy; managed roles and roles at or above Hexguard are never deleted. Message cleanup fetches at most the latest 100 messages per text channel and deletes only messages authored by the exact actor inside the incident window and younger than 14 days.

Structure restoration is targeted to channels and roles referenced by that actor's delete/update audit entries. Audit-log `old` values take precedence for changed attributes; the latest stored snapshot created before the incident supplies any missing structure and is passed through `planRestore` / `applyRestore`. The restore path remaps recreated channel/role IDs in overwrites and guild channel settings. If no suitable pre-incident snapshot exists, only member-role changes supported directly by audit evidence can be reversed; channel/role structure restoration fails closed and the log records why. It never uses a post-incident snapshot as a substitute for missing pre-incident state.

## Snapshots, records and undo

Before cleanup, Hexguard captures and stores an automatic structure snapshot (stored in the snapshot table when it fits the 256 KiB compressed storage limit, otherwise inline in the case up to a 256 KiB compressed storage cap). The case stores the bounded actor-scoped audit journal (including before/after changes), exact recreated-ID maps, snapshot reference/data, cleanup and restore counts, and failures in `undo_data`.

The owner-only **Undo rollback** button is shown only after both the automatic snapshot and final case state are persisted. It attempts to reverse structural changes: remove uniquely identifiable structure recreated by rollback and re-create cleaned channels/roles from the automatic snapshot. Discord does not expose APIs to restore deleted message history or recreate webhook tokens; invite codes, emojis and stickers may also be non-restorable. These limitations are listed in the undo result rather than represented as a complete reversal.

## Logging

The configured Anti-nuke log channel is preferred; otherwise Hexguard looks for a text channel named `hex-logs`. The `Hexguard · Incident rollback` embed reports cleaned and restored resources, reverted changes, and failures. All Discord mutations are sequential with a delay between requests.
