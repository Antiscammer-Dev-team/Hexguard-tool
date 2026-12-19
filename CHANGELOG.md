# Changelog

All notable changes to Hexguard are documented here.

## 2026-12-19 — Third audit (Grok) + data retention

- Removed the threat network (`/threatnet`, `/appeal`, its code, docs and tables). Migration `supabase/retention-and-departures.sql` drops its tables and deletes all stored reports and appeals.
- Hexguard now deletes a server's data automatically 14 days after it is removed (re-adding it cancels this).
- Bounded retention, purged every 6 hours: audit history 90 days by default (30 optional, no unlimited option), closed tickets and their transcripts 90 days, dashboard change history and Bot Screening cases 180 days. Privacy policy v1.8.
- Anti-nuke: an hourly destructive-action cap per actor, and a server-wide breaker for channel/role deletions by 2 or more non-trusted actors.
- Rollback: structure is restored before message cleanup; message cleanup only sweeps recently active channels and has a time budget; invite/emoji/sticker cleanup is skipped quietly when Hexguard was never given that permission.
- Website: uncut nuke-to-restore test video on the homepage; the Founding counter shows only from 10 claimed spots; removed the "direct channel" and "held for 7 days" lines; Hall of Fame removed from navigation until it has entries.

## [Unreleased]

### Added

- Tiered panic lockdown (S1–S4): `/lockdown on level:` sets the auto-revert; exact restore of previous @everyone overwrites; opt-in automatic lockdown for critical Anti-nuke cases.
- Restore permission model: only the owner or owner-delegated trusted admins (`/antinuke delegate`) can apply restores, undo or change rollback mode; every privileged action is logged.
- v1.1: `/setup` questionnaire, incident review report with Apply/Undo, similar-name raid signal and `/raidmode announce`, per-server ban-evasion alerts, "Is it safe?" and speed pages.

### Fixed

- Anti-nuke quarantine still strips dangerous roles when an attacker pre-assigned the quarantine role to themselves.
- A failed containment caused by a Discord rate limit, 5xx or network error no longer burns the per-executor cooldown, so the next event retries.
- Anti-nuke alert/action cooldown maps are pruned, so a long-running process no longer grows them forever.
- Malformed cookies no longer throw in the dashboard API; the Turnstile retry link points to hexguard.pages.dev.
- An uncaught exception now exits the process so the host restarts it cleanly instead of running in an unknown state.
- Threat network receiving is now off by default (opt-in), like sharing.
- Website: removed the disabled DM assistant section and banner, fixed the slash-command count (34), merged the duplicated v1.0.0 changelog entry; privacy policy v1.7 lists every active data store, marks the DM AI assistant as disabled and fixes untranslated fallback text.

- Lockdown no longer requires Manage Server; the invite pause is best-effort.

- Automatic release announcements: when a GitHub Release is published, the Hexguard bot posts a branded embed with Hexguard's own emojis in the official server's announcements channel and publishes it to followers. Owner-only `/announce preview` shows the embed privately first; `RELEASE_ANNOUNCE=off` disables it. The webhook release workflow is now a manual fallback, so releases are never posted twice.
- `hg_partner` and `hg_ticket` emojis.
- Automatic post-incident Anti-nuke rollback with actor-scoped audit planning, bounded incident journaling, cleanup and targeted snapshot restoration; configurable rollback mode.
- Publish the bilingual Trust & Safety page with exact permission-bitfield decoding, enabled privileged intents, Supabase data/retention summary, revocation steps, security controls and controlled-test evidence.

### Fixed

- Fix Spanish mobile labels on Trust & Safety tables, localize the controlled-test scenario names, and prevent the ambient background glow from overflowing narrow viewports.
- `/health` reports Discord readiness after a 90-second startup grace period; `/live` remains an always-200 liveness probe.
- Sign dashboard security-preset previews with `SESSION_SECRET` so they survive deploys and reject stale managed settings.
- Use the shared managed-settings fingerprint when applying presets through `/setup`.
- Route Cloudflare Pages `/auth/*` requests to the Render Discord OAuth handler.
- Security presets can be applied again from the dashboard.
- Dashboard sessions now survive restarts and deploys.

### Changed

- Add configurable Raid message-flood, repeated-content and webhook-spam detection, plus native AutoMod rules for mention spam and invite links.

- Update the privacy policy to describe the available, consent-gated DM AI assistant, its 14+ age confirmation, data handling and Cloudflare Workers AI disclosures; bump the policy version to 1.6.

- Remove the outdated disabled/not-offered statement from the privacy policy age section and bump the policy version to 1.5.

- Lower the optional DM AI assistant eligibility threshold to 14+ in Spain, cite Article 7 LOPDGDD in the bilingual terms/privacy notices, and bump the consent policy version so previous acceptances must be renewed.

## [1.0.0] - 2026-12-17

### Added

- Add configurable Anti-nuke responses through `/setup`: alert, quarantine, kick or ban according to the administrator-selected action.
- Add real-time Raid message-flood and repeated-content detection; inspected message text is kept only in a bounded in-memory detector window and is never written to persistent storage.
- Opt-in daily structure snapshots (`/snapshot enable|disable|now|status|list`): roles, channels, permission overwrites and server settings only, never members or messages; at most 7 kept per server, 24 KiB each, deleted when Hexguard leaves and covered by delete-my-data (#170).
- Guided restore (`/snapshot restore`): preview of roles, role permissions, channels/categories and overwrites that differ from a snapshot, then explicit confirmation. Non-destructive: it only re-creates missing items and puts permissions back, never deletes anything newer or touches members, skips permissions Hexguard cannot grant, and logs the result to the log channel (#173, #174).

### Fixed

- Restore buttons acknowledge immediately and report failures or partial results instead of timing out; extra @everyone/role overwrites added after a snapshot are detected; categories are labelled 📁; snapshot times use Discord timestamps (#174).
- Restore is idempotent: re-created roles and channels are matched by name (and type/parent) so a second restore reports "already matches"; permission removals always apply, and permissions Hexguard cannot grant are listed in the preview and result instead of being dropped silently (#175, #176).
- Keep-alive self-ping every 10 minutes so the free Render instance does not spin down and drop the Discord connection (#174).

## [0.7.1] - 2026-12-17

### Changed

- The optional DM AI assistant now uses Cloudflare Workers AI (Mistral Small 3.1) instead of Google Gemini: no training on content, no retention after the request, covered by Cloudflare's DPA. A shared daily budget keeps it inside the free allowance and replies "try again tomorrow" when it is used up. Earlier Gemini consents no longer count; users see the updated notice again. Still disabled by default (`ENABLE_DM_AI=false`).
- /privacy, terms and legal pages list Cloudflare Workers AI as the AI processor; Google Gemini is removed.

### Fixed

- `/lockdown` pauses invites with Discord incident actions (auto-expiring) instead of the legacy invite toggle that failed with Missing Access; it keeps the log channel writable, reports what really happened, and logs when the lockdown is lifted.
- `/fix` removes only permissions Hexguard can grant back (excluding those inherited from @everyone), shows the rest as "won't be removed", and Undo restores whatever it can and reports the rest; failed undos are logged.
- `/fix` and `/playbook` buttons survive restarts (state in the button), and results on private messages no longer fail with Unknown Message.
- `/playbook` Contain raid/nuke apply and undo work end to end, spare the log channel, post their outcome to the log channel and update the preview embed; option names follow the user's language.
- `/audit` passing checks show a clear confirmation instead of recommendations or an empty field; `/score` and audit texts are localized.
- Dashboard Logs page with "Load older cases" paging and a fallback log channel for fix/raid history.
- Every open critical finding now lowers the score (extra uncapped penalty), and any open critical caps the score at 69 ("needs attention"); warnings keep their per-category caps.
- Slash commands are synchronised with Discord on every deploy; `/version` reports version, commit and registered command count.
- Dashboard change history no longer drops preset, anti-nuke, tickets and retention changes.
- Anti-nuke, Raid Mode and Bot Screening ignore Hexguard's own actions.
- `/lockdown` skips and lists channels Hexguard cannot manage instead of failing.
- `/audit` pages no longer expire after a restart; `@everyone` with Manage Webhooks is a single critical finding that `/fix` can correct.

## [0.7.0] - 2026-12-17

- Add an opt-in Join Gate with Pending-role verification through a Discord button; it is disabled by default, timeout handling is alert-only unless kicking is explicitly enabled, and no Message Content intent is required (#135).
- Add native Discord AutoMod phishing/scam rules with curated presets, non-mutating previews, explicit moderator confirmation and block/alert modes; removal is restricted to Hexguard-managed rule IDs (#136).
- Add a private SOC queue for security-report tickets, with staff-only access, ID-and-status-only cards, aggregate queue metrics and 45-day card/reference retention; underlying ticket cases keep their existing retention policy (#134).

## [0.6.0] - 2026-12-17

- Add tactic labels to Anti-nuke, Raid and Bot Screening cases and embeds, persisting the classified tactic with each case (#127).
- Add privacy-minimized, per-server rolling counter baselines and advisory Anti-nuke threshold suggestions in `/setup` and the dashboard; suggestions are never applied automatically (#128).
- Add manually triggered reversible security playbooks with preview, explicit confirmation, pre-action snapshots, reverse-order undo and tactic-aware audit records (#129). Playbooks reuse the quarantine and lockdown capabilities already delivered in v0.4.0.

## [0.5.0] - 2026-12-17

- Add toxic permission-combination findings to `/audit`, including dangerous role and permission combinations with actionable recommendations (#122).
- Add a moderation 2FA check that identifies roles requiring server-level two-factor authentication and reports the security gap (#123).
- Add opt-in Ghost Ping detection using bounded, metadata-only in-memory monitoring; message content is never stored (#124).
- Persist Ghost Ping opt-in settings across restarts using a service-role-only Supabase table; mention metadata remains in memory and is excluded from persistence (#125).

## [0.4.0] - 2026-12-17

- Add dashboard sign-in protection with server-side Cloudflare Turnstile verification (#75, #77).
- Add security headers to the Cloudflare Pages deployment (#70).
- Add configurable audit-history retention; default is unlimited (0 days), with operator-applied SQL migration (#76).
- Fix static asset caching so updated public assets are not hidden behind stale cache entries (#68).

- Add opt-in Anti-nuke responses with S1–S4 case severity, structured case reports, owner escalation and reversible ban support; automatic actions remain disabled by default (#101).
- Add opt-in Raid Mode with configurable join detection, alert-first defaults, batched alerts and reversible channel/invite lockdown (#115).
- Add Bot Screening for newly added bots with dangerous permissions, owner review and optional quarantine; monitoring and role changes remain opt-in (#116).
- Add Vigilar, Proteger and Búnker security presets with preview, explicit confirmation, stale-state protection and one-step restoration of the previous Anti-nuke/Raid configuration (#118).
- Add the bilingual guided `/setup` wizard for log-channel and preset selection, permission checks, final review and explicit application (#120).

## [0.3.0] - 2026-12-16

- Add alert-only Anti-nuke monitoring with per-event thresholds, trusted-user exclusions, owner exemption, and bilingual audit-log alerts.
- Add secure per-server data deletion with Manage Server authorization, Origin and CSRF protections, and exact server-name confirmation.

## [0.2.0] - 2026-12-16

- Add the DM assistant with permission checks, confirmation for supported fixes, and undo support.
- Persist only the per-user daily quota counter in Supabase; conversation content remains in memory.
- Add the Render-hosted dashboard with Discord OAuth authentication.
- Add branded Discord release announcements through a GitHub Release webhook.
- Improve documentation links, Spanish labels, and CI quality checks.
- Add reproducible npm installs through the committed lockfile.
