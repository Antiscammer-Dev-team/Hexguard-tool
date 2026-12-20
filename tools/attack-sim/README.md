# Anti-nuke Attack Simulator (Test Lab only)

This is a manual, destructive integration test for the Hexguard Anti-nuke response. It is not imported by the bot, is outside the TypeScript build, and is removed from the Render build workspace before deployment.

## Safety requirements

- Only two guilds are approved (hard-coded allowlist): **Hexguard Test Lab** (`1583030263045431399`) and **Hexguard Test Lab XL** (`1584044224305700877`).
- The bot must be installed in **exactly one** guild, and it must be the guild passed in `--guild-id`. The script aborts if the bot is in both labs, in any other guild, or if `--guild-id` is not in the allowlist.
- Set `ATTACK_SIM_TOKEN` in the environment; never put tokens in arguments or files.
- The bot needs only Manage Channels, Manage Roles, Manage Webhooks and Ban Members for the selected scenarios; do not grant it Administrator.
- Only the standalone `ban` scenario requires six distinct IDs of current members of the selected test guild. Aggregate scenarios skip the ban step when IDs are omitted.
- RAID scenarios send test messages and controlled mentions only in `sim-raid`. Link indicators use fake invite paths or reserved `.example` domains.
- Cleanup is restricted to simulator-managed `sim-` resources. It removes marked channels, simulator marker roles, and the simulator's named webhooks; it does not delete unrelated channels or roles.

## Scenarios

- Nuke: `channel-delete`, `role-create`, `role-delete`, `admin-grant`, `webhook`, `ban`.
- RAID: `raid-flood`, `raid-mentions`, `raid-links`, `raid-webhook`, `ghost-ping`.
- Aggregate: `nuke` runs the nuke sequence; `raid` runs all RAID scenarios in order with 15 seconds between scenarios; `all` runs nuke then RAID; `cleanup` removes simulator-managed resources.

## Local run

```sh
# Hexguard Test Lab XL
ATTACK_SIM_TOKEN='…' node tools/attack-sim/attack.mjs --guild-id 1584044224305700877 --scenario raid
# Hexguard Test Lab (original)
ATTACK_SIM_TOKEN='…' node tools/attack-sim/attack.mjs --guild-id 1583030263045431399 --scenario raid
```

Pass `--ids id1,id2,id3,id4,id5,id6` for the standalone `ban` scenario. IDs are optional for aggregate runs and mention scenarios; without IDs, user-targeted mentions and aggregate ban steps are skipped.

## GitHub Actions

Use the manually dispatched **Attack simulator (Test Lab only)** workflow. Configure the repository secret `ATTACK_SIM_TOKEN`. The workflow accepts a `guild` choice (`test-lab-xl`, the default, or `test-lab`), which it maps to the hard-coded guild ID and rejects any other value, plus a scenario and optional comma-separated member IDs; it has no push or pull-request trigger.
