# Architecture (repo map)

One-page map so a new contributor (human or AI) understands Hexguard at first read. Details live in the code and in `docs/how-antinuke-works.md`.

## What it is
Free, open-source Discord security bot: `/audit` (read-only checks), reversible `/fix`, anti-nuke, anti-raid, automatic incident rollback, tickets, moderation, plus a web dashboard and a static website.

## Runtime pieces
| Piece | Where | Hosting |
|---|---|---|
| Bot process (discord.js gateway client + HTTP server) | `src/` → `dist/index.js` | Render free web service (`render.yaml`) |
| HTTP: `/health`, `/live`, `/version`, OAuth (`/auth/*`), dashboard API (`/api/*`) | `src/dashboard-api.ts`, `src/health.ts` | same process, port `PORT` |
| Website + dashboard UI (static HTML/JS) | `docs/` | hexguard.pages.dev (Cloudflare Pages; `docs/_redirects` sends `/auth/*` to Render) |
| Database | `supabase/*.sql` migrations | Supabase Postgres, accessed via REST (`/rest/v1`) with the service-role key, server-side only |
| Attack simulator for tests | `tools/attack-sim/` | CI only (`attack-sim.yml`), removed from the production build |

## Folder map
- `src/index.ts`: entry point. Logs in, registers commands (hash-compared, only PUT on change), wires every event handler and interaction router.
- `src/commands.ts`, `src/commands/*`, `src/registerCommands.ts`: slash command definitions and handlers.
- `src/audit.ts`, `src/collect.ts`, `src/rules/*`: `/audit` = collect guild state → run rules → findings and score. Read-only.
- `src/fix*.ts`: `/fix` actions with preview, explicit confirmation and undo.
- `src/antinuke*.ts`, `src/prenuke-chain.ts`, `src/counter-baselines.ts`: anti-nuke detection from audit-log events, thresholds per window, trusted users/roles, dry-run/test mode, response actions (kick, quarantine, timeout).
- `src/snapshots.ts`, `src/snapshot-codec.ts`, `src/incident-rollback*.ts`, `src/snapshot-restore.ts`, `src/restore-delegates.ts`: guild snapshots, cleanup + restore after an incident, Undo, and who may restore (owner or delegates).
- `src/raid*.ts`, `src/message-flood*.ts`, `src/join-gate.ts`, `src/join-clusters.ts`, `src/honeypot.ts`, `src/ban-evasion.ts`, `src/automod-phishing.ts`, `src/phishing-list.ts`: anti-raid and spam protection.
- `src/tickets*.ts`, `src/moderation*.ts`: tickets and moderation cases with expiry and appeal notices.
- `src/dashboard-api.ts`, `src/dashboard-session.ts`, `src/turnstile.ts`: dashboard backend (Discord OAuth, signed session cookie, Turnstile, per-guild authorization).
- `src/plans.ts`, `src/entitlements.ts`, `src/founding.ts`, `src/community-roles.ts`: limits, premium, Founding 100, official community roles.
- `src/telemetry.ts`: Sentry. `src/workers-ai.ts`, `src/dm-*`: optional DM assistant via Cloudflare Workers AI (off by default).
- `test/`, `tests/`: Vitest suites. `scripts/`: catalog generation, social/release assets. `design/`, `assets/`: visuals.

## Main data flows
1. **Attack:** gateway event (channel/role delete, ban…) → `antinuke` reads the audit log for the actor → counters per window → over threshold and not trusted → response action → incident case → rollback (`incident-rollback-runner`) restores structure from the latest snapshot, then cleans up → report to log channel with Undo.
2. **Audit:** `/audit` → `collect` → `rules/*` → paged embeds; summary stored in Supabase (bounded retention).
3. **Dashboard:** browser on hexguard.pages.dev → `/auth/discord` (OAuth) → session cookie → `/api/guilds/:id/<section>` → `authorized()` checks the user has Manage Server and Hexguard is in that guild → read/write settings in Supabase.

## Security boundaries
- Never requests Administrator or Manage Server; invite bitfields are built in `src/invite-permissions.ts` and locked by tests.
- Secrets only in Render env vars (`DISCORD_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `DISCORD_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY`…). The service-role key never reaches the browser.
- Every dashboard API call is authorized per guild. Destructive actions need preview + confirmation; restores need owner or delegate.
- Data retention: purged every 6 h; server data deleted 14 days after removal (`supabase/retention-and-departures.sql`).

## Run / test / deploy
```sh
npm ci
npm run typecheck && npm test && npm run build
npm run dev            # needs .env (DISCORD_TOKEN, CLIENT_ID, GUILD_ID)
```
CI: `ci.yml` (lint, typecheck, tests, build), `codeql.yml`, `gitleaks.yml`, `zap.yml` (passive scan of the site), `attack-sim.yml`. Deploy: Render builds the bot from the repo (`render.yaml`); the site is served from `docs/`. SQL migrations are applied manually and need the owner's approval.

## Gotchas
- Render free tier sleeps and cold-starts; `/health` returns 503 if Discord isn't ready after 90 s.
- `src/index.ts` (~3.9k lines) and `src/dashboard-api.ts` (~3.1k lines) are the big files; most features plug in there.
- Server Members Intent must be enabled in the Developer Portal; Presence Intent is optional.
- Role restore is implemented but not yet live-tested; channel restore is.
