# Hexguard

<p align="center"><img src="docs/media/hexguard-demo.gif" alt="Hexguard live test: raid flood detected and attacker kicked, then 3 deleted channels restored automatically" width="300"></p>

**Free, open-source Discord security bot.** Anti-nuke, anti-raid and automatic incident rollback: it kicks the attacker, cleans up what they created and restores deleted channels with their permissions. Tested live against a real attack bot.

[Website](https://hexguard.pages.dev) · [Why trust Hexguard?](https://hexguard.pages.dev/trust) · [Full demo videos](https://hexguard.pages.dev/trust#demo-video)

**Live test numbers** (real attack bot, free hosting, uncut recordings): raid flood stopped in ~0.5 s · nuker kicked in ~1–2.5 s · 3 deleted channels restored in ~10 s. Never asks for Administrator or Manage Server (17 permissions). English and Spanish.

## FAQ

**Is Hexguard free?** Yes. Anti-nuke, anti-raid, automatic restore with Undo, lockdown and the audit are free, and core protection and recovery stay free.

**How do I restore a nuked Discord server?** Discord has no undo for deleted channels. If Hexguard was in the server before the attack, it stops the attacker and recreates deleted channels from the snapshot taken before the first destructive action, with permission overrides and slowmode; the owner can review and Undo. Channel restore is live-tested; role restore is implemented but not yet live-tested.

**How do I stop a raid?** Run `/setup` (or `/setup quick:True`) and `/raid on`. Hexguard deletes floods, mass mentions and invite/webhook spam and times out or kicks the accounts. `/lockdown` locks channels and later restores the exact previous permissions.

**Is it safe to add?** The default invite asks for 17 permissions, each tied to a named feature, with links to the code on the [Is it safe?](https://hexguard.pages.dev/is-it-safe) page. The code is MIT-licensed and public.

**Can I use Hexguard in DMs?** Yes. [Add it to your account](https://discord.com/oauth2/authorize?client_id=1582424101820305470&integration_type=1&scope=applications.commands) (no server needed) and use `/check-link`, `/check-invite` and `/botcheck` in any DM, group DM or server. Replies are private and nothing you check is stored. Full protection still needs Hexguard in the server.

More: [How the anti-nuke works](docs/how-antinuke-works.md) · [FAQ](https://hexguard.pages.dev/faq) · [Speed benchmark](https://hexguard.pages.dev/speed) · [Support server](https://discord.gg/MTAwtMN7Fz)

---
Bot de auditoría de seguridad de Discord con 31 comprobaciones y arreglos reversibles sujetos a confirmación administrativa.

Requiere Node.js 20+, bot de Discord y Server Members Intent activado. Presence Intent es opcional para la detección offline.

Copia .env.example a .env y define DISCORD_TOKEN, CLIENT_ID y GUILD_ID. La URL pública canónica del servicio se define como `PUBLIC_BASE_URL=https://hexguard-4uhp.onrender.com`. Nunca subas el token.

```sh
npm ci
npm run typecheck && npm test && npm run build
npm run deploy:dev # registro inmediato en GUILD_ID
npm run deploy:global # registro global, propagación gradual
npm run dev
```

/audit requiere Gestionar servidor. Reglas v0.2.0: bots con Administrator; roles gestionados de bots por encima del admin humano superior; @everyone peligroso; canales staff expuestos (heurística de nombre); exceso/solapamiento de bots; bots offline (Presence Intent); nivel de verificación. Discord no permite consultar comandos de otras aplicaciones; openStaffCommands se aplaza a v0.2. Las auditorías completas almacenan resúmenes (servidor, puntuación y hallazgos) en Supabase. /audit es de solo lectura; /fix puede aplicar cambios reversibles tras vista previa y confirmación explícita.

## Desplegar en Render (gratis)

Hexguard puede ejecutarse como **Render Free Web Service**. El servicio expone un endpoint HTTP mínimo `/health` para comprobar que el proceso está activo.

1. Crea una cuenta gratuita en [Render](https://render.com/).
2. En el panel, selecciona **New → Blueprint** y conecta este repositorio (`HexDrifter0/Hexguard-Discord-Bot`). Render detectará el archivo `render.yaml` de la raíz y propondrá crear el servicio.
3. En la configuración del servicio, añade los valores secretos:
   - `DISCORD_TOKEN`: token del bot de Discord.
   - `CLIENT_ID`: ID de la aplicación de Discord.
   - `ENABLE_PRESENCES`: permanece en `false` salvo que configures expresamente el intent de presencia.
4. Espera a que termine el primer deploy. Render instalará dependencias con `npm install`, compilará TypeScript y arrancará `node dist/index.js`.
5. Comprueba el endpoint sustituyendo el nombre por el subdominio asignado a tu servicio: `${PUBLIC_BASE_URL}/health`. La respuesta esperada es HTTP 200 con el texto `ok`.

### Mantener despierto el servicio

El plan Free puede suspender el servicio tras un periodo de inactividad y puede reiniciarlo. Para intentar mantenerlo activo, crea una cuenta gratuita en [UptimeRobot](https://uptimerobot.com/) y configura un monitor **HTTP(s)** a `${PUBLIC_BASE_URL}/health` con un intervalo de **5 minutos**. Los pings de keep-alive no garantizan disponibilidad continua ni evitan todas las suspensiones o reinicios: el comportamiento y los límites dependen del plan gratuito de Render.

### Registrar los comandos de Discord

Los comandos globales se sincronizan solos en cada arranque/deploy: el bot compara un hash de la definición local con la de Discord y solo hace PUT si cambió. Para desactivarlo explícitamente, pon `REGISTER_COMMANDS=never`.

Comprueba la versión desplegada en `/version` (JSON con versión y commit) o en las cabeceras `X-Hexguard-Version` / `X-Hexguard-Commit` de `/health`.

El registro global es idempotente: repetirlo actualiza la definición de los comandos y no crea duplicados.

### Operación y límites

Render asigna la variable `PORT` al servicio; Hexguard escucha en ese puerto y responde a `GET /health`. No fijes manualmente un puerto distinto en el panel. El plan Free puede dormir, reiniciar o tener arranques en frío; no lo uses como garantía de disponibilidad crítica. Mantén `DISCORD_TOKEN` como secreto y no lo incluyas en el repositorio ni en logs.


### Official community roles

Community role automation is isolated to the guild configured by `COMMUNITY_GUILD_ID`. Set `EARLY_SUPPORTER_ROLE_ID` to the permanent Early Supporter role, `BETA_TESTER_ROLE_ID` to the Beta Tester role, and optionally `BETA_TESTER_CAP` (default: 100). Early Supporter slot claims require `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

The bot requests Discord's privileged `GuildMembers` gateway intent in code. Before enabling these features, the application owner must also enable **Server Members Intent** under **Discord Developer Portal → Applications → Bot → Privileged Gateway Intents**. The intent is required for member-join events, role-update events, and the existing-member backfill. The separate Presence Intent is not required.

After Quest has reviewed and applied `supabase/community-roles.sql`, run `npm run backfill:community-roles` once with the bot token and community configuration. The script ignores bots, processes human members by join date, and can be rerun safely.

## Discord invite permission tiers

All invite links use the `bot` and `applications.commands` OAuth scopes. None requests `Administrator`. Recommended and Full include `Manage Messages` (permission bit 8192) so Raid Mode can remove spam; Audit-only does not.

- Audit-only: https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=85120&integration_type=0&scope=bot+applications.commands
- Recommended (default): https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=1495454051478&integration_type=0&scope=bot+applications.commands
- Full: https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=1495454051510&integration_type=0&scope=bot+applications.commands
- User install (your account, no server, no permissions): https://discord.com/oauth2/authorize?client_id=1582424101820305470&integration_type=1&scope=applications.commands — only `/check-link`, `/check-invite` and `/botcheck`.

Bitfields are composed from `PermissionFlagsBits` in `src/invite-permissions.ts` and locked by exact-value tests.
