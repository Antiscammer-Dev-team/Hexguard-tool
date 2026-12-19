/**
 * Safe moderation phase 3: temporary bans and timeouts end on their own.
 * A sweeper runs every minute against the database, so nothing is lost on restart: a ban that
 * expired while the bot was down is lifted on the first sweep after it comes back.
 * Discord ends timeouts itself; the sweeper only closes the case and sends the expiry DM.
 */
import { EmbedBuilder, type Client, type Guild } from 'discord.js';
import { emoji } from './emojis.js';
import { logChannel } from './guild-modes.js';
import { listDueBans, listDueTimeouts, updateModCase, type ModCase } from './moderation-store.js';
import { getModSettings } from './moderation-store.js';

export const SWEEP_INTERVAL_MS = 60_000;
const guildEs = (guild: Guild) => guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;

export function expiryText(
  kind: 'ban' | 'timeout',
  guildName: string,
  caseNumber: number,
  es: boolean,
) {
  return kind === 'ban'
    ? es
      ? emoji('unlock') +
        ' Tu baneo temporal en ' +
        guildName +
        ' (caso #' +
        caseNumber +
        ') ha terminado. Puedes volver a entrar con una invitación.'
      : emoji('unlock') +
        ' Your temporary ban in ' +
        guildName +
        ' (case #' +
        caseNumber +
        ') has ended. You can rejoin with an invite.'
    : es
      ? emoji('unlock') +
        ' Tu aislamiento en ' +
        guildName +
        ' (caso #' +
        caseNumber +
        ') ha terminado. Ya puedes volver a hablar.'
      : emoji('unlock') +
        ' Your timeout in ' +
        guildName +
        ' (case #' +
        caseNumber +
        ') has ended. You can talk again.';
}

async function notify(guild: Guild, modCase: ModCase, kind: 'ban' | 'timeout') {
  const settings = await getModSettings(guild.id).catch(() => ({ dmNotices: true, appeals: true }));
  if (!settings.dmNotices) return 'off';
  const user = await guild.client.users.fetch(modCase.targetId).catch(() => null);
  if (!user || user.bot) return null;
  const sent = await user
    .send({
      content: expiryText(kind, guild.name, modCase.caseNumber, guildEs(guild)),
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
  return sent ? 'sent' : 'failed';
}

async function log(guild: Guild, modCase: ModCase, kind: 'ban' | 'timeout', lifted: boolean) {
  const channel = await logChannel(guild).catch(() => null);
  if (!channel) return;
  const es = guildEs(guild);
  await channel
    .send({
      embeds: [
        new EmbedBuilder()
          .setColor(lifted ? 0x2ecc71 : 0xe67e22)
          .setTitle(
            (es ? 'Caso #' : 'Case #') +
              modCase.caseNumber +
              ' · ' +
              (kind === 'ban'
                ? es
                  ? 'Baneo temporal terminado'
                  : 'Temporary ban ended'
                : es
                  ? 'Aislamiento terminado'
                  : 'Timeout ended'),
          )
          .setDescription(
            '<@' +
              modCase.targetId +
              '> (' +
              modCase.targetId +
              ')' +
              (lifted
                ? ''
                : es
                  ? '\nNo se pudo quitar el baneo: revisa los permisos de Hexguard.'
                  : "\nCouldn't lift the ban: check Hexguard's permissions."),
          )
          .setTimestamp(),
      ],
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
}

export async function sweepExpiredModeration(client: Client, now = new Date()) {
  let lifted = 0;
  for (const modCase of await listDueBans(now)) {
    const guild = client.guilds.cache.get(modCase.guildId);
    if (!guild) continue; // Not in this server any more: the 90-day purge cleans it up.
    const ban = await guild.bans.fetch(modCase.targetId).catch(() => null);
    let ok = true;
    if (ban)
      ok = Boolean(
        await guild.bans
          .remove(modCase.targetId, 'Hexguard: temporary ban ended · case #' + modCase.caseNumber)
          .catch(() => null),
      );
    if (!ok) {
      // Retry on the next sweep; note it and tell staff only the first time.
      if (!modCase.notes.some((n) => n.text === 'Automatic unban failed.')) {
        await updateModCase(modCase, {
          notes: [
            ...modCase.notes,
            {
              by: client.user?.id ?? 'hexguard',
              at: now.toISOString(),
              text: 'Automatic unban failed.',
            },
          ],
        }).catch(() => undefined);
        await log(guild, modCase, 'ban', false);
      }
      continue;
    }
    await updateModCase(modCase, { expired_at: now.toISOString() }).catch(() => undefined);
    if (ban) {
      lifted++;
      await notify(guild, modCase, 'ban');
      await log(guild, modCase, 'ban', true);
    }
  }
  for (const modCase of await listDueTimeouts(now)) {
    const guild = client.guilds.cache.get(modCase.guildId);
    if (!guild) continue;
    await updateModCase(modCase, { expired_at: now.toISOString() }).catch(() => undefined);
    await notify(guild, modCase, 'timeout');
  }
  return lifted;
}

export function startModerationExpirySweeper(client: Client) {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void sweepExpiredModeration(client)
      .catch((error) => console.error('Moderation expiry sweep failed:', error))
      .finally(() => {
        running = false;
      });
  };
  tick();
  setInterval(tick, SWEEP_INTERVAL_MS).unref();
}
