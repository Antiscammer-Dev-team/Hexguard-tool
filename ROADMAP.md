# Hexguard roadmap

Release versions are published only after every feature assigned to that version is merged into `main`. A release PR then updates the package, bot footer, public version indicator, roadmap, and changelog. Git tags and GitHub Releases are created only after that release PR is merged and reviewed by Quest.

- **v0.3.0 — released:** alert-only Anti-nuke monitoring; secure per-server data deletion.
- **v0.4.0 — released (2026-12-17):** opt-in Anti-nuke actions and S1–S4 case reports with owner escalation; opt-in Raid Mode with reversible lockdown; Bot Screening with owner review and optional quarantine; Vigilar / Proteger / Búnker security presets with preview and restoration; bilingual guided `/setup` wizard.
- **v0.5.0 — released (2026-12-17):** toxic permission-combination findings; moderation 2FA check; opt-in, metadata-only Ghost Ping detection with persisted configuration settings.
- **v0.6.0 — released (2026-12-17):** tactic labels across Anti-nuke, Raid and Bot Screening; privacy-minimized per-server counter baselines with advisory threshold suggestions; and manually triggered reversible playbooks with preview, confirmation and snapshot-based undo. Quarantine and reversible Raid lockdown were already delivered in v0.4.0 and are reused by the playbooks.
- **v0.7.1 — released (2026-12-17):** patch release with the live-test fixes (lockdown invite pause, reversible `/fix`, playbooks, audit texts, Logs paging); DM AI moved to Cloudflare Workers AI, still off by default.
- **v0.7.0 — released (2026-12-17):** opt-in Join Gate with Pending-role verification; native Discord AutoMod phishing/scam rules with curated presets and explicit confirmation; and a private, staff-only SOC queue with ID-only cards, aggregate metrics and 45-day queue-card retention.
- **v1.0.0 — released (2026-12-17):** opt-in daily structure snapshots and non-destructive guided restore with preview and confirmation.
- **Post-v1.0 — planned:** monthly owner security report with aggregate-only metrics, dashboard opt-out, and log-channel fallback; depends on case storage and snapshots/restore.

All features must use supported Discord APIs and comply with Discord Terms of Service. No DM reading, self-bots, or cross-server tracking without explicit opt-in. Destructive actions remain disabled by default; changes must be reversible where Discord supports it. SQL migrations are idempotent, enable RLS, and grant access only to `service_role`.
