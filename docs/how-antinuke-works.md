# How Hexguard's anti-nuke works

Hexguard is a free, open-source (MIT) Discord security bot. This page explains how it detects a nuke, contains it and rolls it back, with the numbers from our live tests. Feedback on the approach is welcome: open a [Discussion](https://github.com/HexDrifter0/Hexguard-Discord-Bot/discussions) or an issue.

We tested it against a second bot we wrote to attack our own test server: mass channel delete, role spam and message floods.

## 1. Detection

- **Event + audit-log attribution.** Hexguard listens to destructive events (`channelDelete`, `roleCreate`, `roleDelete`, `webhookCreate`, bans, kicks…) and attributes each one to an executor through the audit log. Audit-log entries can arrive late, so the lookup retries briefly before giving up.
- **Per-executor sliding windows.** Each executor gets its own window, for example 3+ destructive actions in 10 s. Crossing it is treated as a nuke. The server owner and explicitly trusted admins (`/antinuke delegate`) only trigger alerts.
- **Message floods.** Repeated content and mention bursts from one user in a short window are treated as a raid flood.

## 2. Containment

- **Strip the executor.** Hexguard removes the attacker's roles. If the attacker is a bot, it kicks it, because a bot's managed role can't be removed.
- **Never wait for a human.** Containment runs first. Alerts, DMs and reports are fire-and-forget, so they never slow it down.
- **Tiered panic levels (S1–S4).** Severe cases can lock the server or the affected channels. `/lockdown` restores the exact previous permission overwrites when it's lifted. Auto-lockdown is opt-in.

## 3. Rollback

- **Periodic structure snapshots:** channels, permission overwrites, slowmode and order.
- **The right restore point.** Hexguard restores from the newest snapshot taken *before* the first destructive action, with an audit-log fallback. Snapshots taken during the incident are tagged and skipped. Otherwise you would "restore" the damaged state.
- **Faithful restore.** Recreated channels keep their position and permission overwrites. The owner gets an **Undo** button.
- **Who can restore.** Restore, Undo and rollback-mode changes are limited to the owner and up to 5 trusted admins, and every use is logged.

More detail: [automatic-incident-rollback.md](automatic-incident-rollback.md).

## 4. Live test results

From recorded tests against a real attack bot, on free hosting:

| What | Result |
|---|---|
| Attacker bot kicked | ~1–2.5 s after it started deleting channels |
| Message flood detected and cleaned | ~0.5 s (8 of 8 spam messages deleted) |
| 3 deleted channels restored | ~10 s later, overwrites and slowmode intact |
| Roles lost in the nuke test | 0 |

**Not live-tested yet:** restoring deleted roles, especially roles that sit above the attacker. Role restore is implemented, but we only claim what we have tested. Discord has no API to bring back deleted messages or webhook tokens.

Recordings and method: [Speed benchmark](https://hexguard.pages.dev/speed).

## 5. Extra layers (v1.2)

Nukes rarely come alone. These layers cover the other common attacks:

- **Mass-mention guard:** bursts of @everyone, @here or big-role pings are deleted and the sender is timed out.
- **Webhook guard:** every webhook create or edit is logged with who did it. A webhook that starts spamming links or pings is deleted. `/webhooks audit` lists every webhook and flags new ones.
- **Permission drift alert:** when someone adds a dangerous permission to a role, staff get an alert with a **Revert permissions** button.
- **Vanity URL watch:** a changed vanity URL is logged and the owner gets recovery steps. Bots can't set a vanity URL, so Hexguard doesn't claim to restore it.
- **Compromised staff:** the same link or text posted across several channels in a minute is deleted, the sender is timed out, and the owner gets password and 2FA advice.
- **Scam links:** `/automod-pack` installs a native Discord AutoMod rule against masked links, look-alike domains and free-nitro bait. It works even if Hexguard is offline. QR-login and fake "verify" links are caught too.
- **Threat network (opt-in):** servers can share bans of nukers, raiders and scammers. Sharing is off by default and the default action is an alert, not a ban. Only user ID, server ID and category are stored, never messages. Reports expire after 180 days, and anyone flagged can `/appeal`.

## Questions we'd love feedback on

1. How do you handle audit-log delays under heavy load without false positives?
2. Is there a better approach than per-executor windows for slow "silent" nukes spread over minutes?
3. Has anyone restored roles reliably, including their position in the hierarchy?

Open a [Discussion](https://github.com/HexDrifter0/Hexguard-Discord-Bot/discussions) or join the [support server](https://discord.gg/MTAwtMN7Fz).
