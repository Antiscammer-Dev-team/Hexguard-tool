# Hexguard roadmap

Release versions are published only after every feature assigned to that version is merged into `main`. A release PR then updates the package, bot footer, public version indicator, roadmap, and changelog. Git tags and GitHub Releases are created only after that release PR is merged and reviewed by Quest.

- **v0.3.0 — complete / release candidate:** alert-only Anti-nuke monitoring; secure per-server data deletion.
- **v0.4 — in progress:** Anti-nuke actions (S1–S4, case reports, owner escalation), Anti-raid, dashboard-pro presets; security.txt, Dependabot and CodeQL, security and trust pages, privacy data table, Hall of Fame, public changelog.
- **v0.5 — planned:** setup wizard, toxic finding combinations, moderation 2FA check.
- **v0.6 — planned:** quarantine and lockdown, reversible playbooks, tactic labels, per-server counter baselines.
- **v0.7 — planned:** join gate, native AutoMod phishing rules, private SOC case queue.
- **v1.0 — planned:** daily snapshots and guided restore.
- **Post-v1.0 — planned:** monthly owner security report with aggregate-only metrics, dashboard opt-out, and log-channel fallback; depends on case storage and snapshots/restore.

All features must use supported Discord APIs and comply with Discord Terms of Service. No DM reading, self-bots, or cross-server tracking without explicit opt-in. Destructive actions remain disabled by default; changes must be reversible where Discord supports it. SQL migrations are idempotent, enable RLS, and grant access only to `service_role`.
