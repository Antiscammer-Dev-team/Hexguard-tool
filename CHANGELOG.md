# Changelog

All notable changes to Hexguard are documented here.

## [Unreleased] (v0.4 en curso)

- Add dashboard sign-in protection with server-side Cloudflare Turnstile verification (#75, #77).
- Add security headers to the Cloudflare Pages deployment (#70).
- Add configurable audit-history retention; default is unlimited (0 days), with operator-applied SQL migration (#76).
- Fix static asset caching so updated public assets are not hidden behind stale cache entries (#68).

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
