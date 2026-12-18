import {
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
} from 'discord.js';
import { emoji } from './emojis.js';
import { postRaidLog } from './raid-runtime.js';
import { isAppOwner } from './release-announcer.js';
import { isSpanishLocale, replyError, replyInfo, replyOk, replyWarn } from './reply.js';

/**
 * v1.2 #10 Opt-in threat network with appeals.
 * Servers that opt in (share) report users they banned for nukes, raids or scams.
 * Receiving servers get an alert on join (default) or, only if they opt in, an auto-ban,
 * once a user has reports from at least `min_reports` OTHER servers.
 * Stored: user ID, reporting server ID, category, reporter ID. No messages. 180-day retention.
 */

export const CATEGORIES = ['nuke', 'raid', 'scam', 'compromised', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
export type ReceiveMode = 'off' | 'alert' | 'autoban';
export type NetworkSettings = {
  shareEnabled: boolean;
  receiveMode: ReceiveMode;
  minReports: number;
};
export const DEFAULT_NETWORK: NetworkSettings = {
  shareEnabled: false,
  receiveMode: 'alert',
  minReports: 2,
};
export const RETENTION_DAYS = 180;

/** Distinct OTHER servers that reported the user; the joining server never counts itself. */
export function evaluateReports(
  reports: Array<{ guild_id: string; category: string }>,
  joiningGuildId: string,
  minReports: number,
) {
  const others = reports.filter((r) => r.guild_id !== joiningGuildId);
  const guilds = new Set(others.map((r) => r.guild_id));
  const categories = [...new Set(others.map((r) => r.category))];
  return { count: guilds.size, categories, flagged: guilds.size >= minReports };
}

export function normalizeSettings(row: Record<string, unknown> | undefined): NetworkSettings {
  if (!row) return { ...DEFAULT_NETWORK };
  const mode = row.receive_mode;
  return {
    shareEnabled: row.share_enabled === true,
    receiveMode: mode === 'off' || mode === 'autoban' ? mode : 'alert',
    minReports:
      typeof row.min_reports === 'number' && row.min_reports >= 1 && row.min_reports <= 10
        ? row.min_reports
        : 2,
  };
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      'Threat network storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 200),
    );
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

const enc = encodeURIComponent;

export async function getNetworkSettings(guildId: string): Promise<NetworkSettings> {
  try {
    const rows = await db('threat_network_settings?guild_id=eq.' + enc(guildId) + '&select=*');
    return normalizeSettings(rows?.[0]);
  } catch {
    return { ...DEFAULT_NETWORK };
  }
}

async function onJoin(member: GuildMember) {
  if (member.user.bot) return;
  const settings = await getNetworkSettings(member.guild.id);
  if (settings.receiveMode === 'off') return;
  const reports = (await db(
    'threat_reports?user_id=eq.' + enc(member.id) + '&select=guild_id,category',
  ).catch(() => [])) as Array<{ guild_id: string; category: string }>;
  const result = evaluateReports(reports, member.guild.id, settings.minReports);
  if (!result.flagged) return;
  let banned = false;
  if (settings.receiveMode === 'autoban' && member.bannable)
    banned = await member
      .ban({ reason: 'Hexguard threat network: reported by ' + result.count + ' servers' })
      .then(
        () => true,
        () => false,
      );
  await postRaidLog(
    member.guild,
    'Hexguard · Threat network match',
    '<@' +
      member.id +
      '> (`' +
      member.id +
      '`) was reported by **' +
      result.count +
      '** other servers for: ' +
      result.categories.join(', ') +
      '.\n' +
      (banned
        ? 'Auto-ban is on for this server, so they were banned.'
        : 'Alert only. Review before acting; reports can be wrong. The user can appeal with /appeal.'),
    0xe74c3c,
  );
}

export async function purgeOldReports() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
  await db('threat_reports?created_at=lt.' + enc(cutoff), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  }).catch(() => undefined);
}

export async function handleThreatNetCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'threatnet') return false;
  const sub = i.options.getSubcommand();
  const guild = i.guild;
  if (!guild) {
    await replyError(i, { en: 'Use this in a server.', es: 'Úsalo en un servidor.' });
    return true;
  }
  try {
    if (sub === 'review' || sub === 'decide') return await review(i, sub), true;
    if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await replyError(i, { en: 'You need Manage Server.', es: 'Necesitas Gestionar servidor.' });
      return true;
    }
    const current = await getNetworkSettings(guild.id);
    if (sub === 'settings') {
      const share = i.options.getBoolean('share');
      const receive = i.options.getString('receive') as ReceiveMode | null;
      const min = i.options.getInteger('min_reports');
      if (receive === 'autoban' && i.user.id !== guild.ownerId) {
        await replyError(i, {
          en: 'Only the server owner can turn on auto-ban.',
          es: 'Solo el dueño del servidor puede activar el auto-ban.',
        });
        return true;
      }
      const next: NetworkSettings = {
        shareEnabled: share ?? current.shareEnabled,
        receiveMode: receive ?? current.receiveMode,
        minReports: min ?? current.minReports,
      };
      await db('threat_network_settings?on_conflict=guild_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          guild_id: guild.id,
          share_enabled: next.shareEnabled,
          receive_mode: next.receiveMode,
          min_reports: next.minReports,
          updated_by: i.user.id,
          updated_at: new Date().toISOString(),
        }),
      });
      await replyOk(i, {
        en:
          'Threat network: share **' +
          (next.shareEnabled ? 'on' : 'off') +
          '**, receive **' +
          next.receiveMode +
          '**, needs reports from **' +
          next.minReports +
          '** other servers.',
        es:
          'Red de amenazas: compartir **' +
          (next.shareEnabled ? 'sí' : 'no') +
          '**, recibir **' +
          next.receiveMode +
          '**, requiere reportes de **' +
          next.minReports +
          '** servidores más.',
      });
      return true;
    }
    if (sub === 'status') {
      await replyInfo(i, {
        en:
          'Share: **' +
          (current.shareEnabled ? 'on' : 'off') +
          '** · Receive: **' +
          current.receiveMode +
          '** · Min reports: **' +
          current.minReports +
          '**. Only user IDs and a category are shared, never messages. Reports expire after 180 days.',
        es:
          'Compartir: **' +
          (current.shareEnabled ? 'sí' : 'no') +
          '** · Recibir: **' +
          current.receiveMode +
          '** · Reportes mínimos: **' +
          current.minReports +
          '**. Solo se comparten IDs de usuario y una categoría, nunca mensajes. Los reportes caducan a los 180 días.',
      });
      return true;
    }
    if (sub === 'report') {
      if (!current.shareEnabled) {
        await replyWarn(i, {
          en: 'Turn on sharing first: `/threatnet settings share:true`.',
          es: 'Activa compartir primero: `/threatnet settings share:true`.',
        });
        return true;
      }
      const user = i.options.getUser('user', true);
      const category = i.options.getString('category', true) as Category;
      const ban = await guild.bans.fetch(user.id).catch(() => null);
      if (!ban) {
        await replyError(i, {
          en: 'You can only report users that are banned in this server.',
          es: 'Solo puedes reportar usuarios baneados en este servidor.',
        });
        return true;
      }
      await db('threat_reports?on_conflict=user_id,guild_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          user_id: user.id,
          guild_id: guild.id,
          category,
          reported_by: i.user.id,
        }),
      });
      await replyOk(i, {
        en: 'Reported `' + user.id + '` (' + category + ') to the network.',
        es: 'Reportado `' + user.id + '` (' + category + ') a la red.',
      });
      return true;
    }
    if (sub === 'withdraw') {
      const user = i.options.getUser('user', true);
      await db('threat_reports?user_id=eq.' + enc(user.id) + '&guild_id=eq.' + enc(guild.id), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      await replyOk(i, { en: 'Report withdrawn.', es: 'Reporte retirado.' });
      return true;
    }
  } catch (error) {
    console.warn('threatnet failed', error);
    await replyError(i, {
      en: 'The threat network is unavailable right now.',
      es: 'La red de amenazas no está disponible ahora mismo.',
    });
    return true;
  }
  return false;
}

/** /appeal: open to everyone, routed before the Manage Server gate. */
export async function handleAppealCommand(i: ChatInputCommandInteraction) {
  try {
    await appeal(i);
  } catch (error) {
    console.warn('appeal failed', error);
    await replyError(i, {
      en: 'Appeals are unavailable right now.',
      es: 'Las apelaciones no están disponibles ahora mismo.',
    });
  }
}

async function appeal(i: ChatInputCommandInteraction) {
  const reports = (await db(
    'threat_reports?user_id=eq.' + enc(i.user.id) + '&select=guild_id',
  )) as unknown[];
  if (!reports.length) {
    await replyInfo(i, {
      en: 'You are not on the Hexguard threat network.',
      es: 'No estás en la red de amenazas de Hexguard.',
    });
    return;
  }
  const open = (await db(
    'threat_appeals?user_id=eq.' + enc(i.user.id) + '&status=eq.open&select=id',
  )) as unknown[];
  if (open.length) {
    await replyInfo(i, {
      en: 'You already have an open appeal.',
      es: 'Ya tienes una apelación abierta.',
    });
    return;
  }
  const message = i.options.getString('message', true).slice(0, 1000);
  await db('threat_appeals', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: i.user.id, message }),
  });
  await replyOk(i, {
    en: 'Appeal sent. The Hexguard team will review it.',
    es: 'Apelación enviada. El equipo de Hexguard la revisará.',
  });
}

async function review(i: ChatInputCommandInteraction, sub: string) {
  if (!(await isAppOwner(i.client, i.user.id))) {
    await replyError(i, {
      en: 'Only the Hexguard team can review appeals.',
      es: 'Solo el equipo de Hexguard puede revisar apelaciones.',
    });
    return;
  }
  const es = isSpanishLocale(i.locale);
  if (sub === 'review') {
    const rows = (await db(
      'threat_appeals?status=eq.open&select=id,user_id,message,created_at&order=created_at.asc&limit=10',
    )) as Array<{ id: number; user_id: string; message: string }>;
    const embed = new EmbedBuilder()
      .setColor(0x172b3a)
      .setTitle(emoji('ticket') + (es ? ' Apelaciones abiertas' : ' Open appeals'))
      .setDescription(
        rows.length
          ? rows
              .map((r) => '**#' + r.id + '** `' + r.user_id + '`: ' + r.message.slice(0, 300))
              .join('\n\n')
              .slice(0, 4000)
          : es
            ? 'No hay apelaciones.'
            : 'No open appeals.',
      );
    await i.editReply({ embeds: [embed] });
    return;
  }
  const id = i.options.getInteger('id', true);
  const accept = i.options.getBoolean('accept', true);
  const rows = (await db(
    'threat_appeals?id=eq.' + id + '&status=eq.open&select=user_id',
  )) as Array<{ user_id: string }>;
  if (!rows.length) {
    await replyError(i, { en: 'Appeal not found.', es: 'Apelación no encontrada.' });
    return;
  }
  await db('threat_appeals?id=eq.' + id, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      status: accept ? 'accepted' : 'rejected',
      decided_at: new Date().toISOString(),
      decided_by: i.user.id,
    }),
  });
  if (accept)
    await db('threat_reports?user_id=eq.' + enc(rows[0].user_id), {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  await replyOk(i, {
    en: accept ? 'Accepted: all reports for that user removed.' : 'Rejected.',
    es: accept ? 'Aceptada: se han borrado todos los reportes de ese usuario.' : 'Rechazada.',
  });
}

export function registerThreatNetwork(client: Client) {
  client.on(Events.GuildMemberAdd, (m) => {
    void onJoin(m).catch((e) => console.warn('Threat network join check failed', e));
  });
  client.once(Events.ClientReady, () => {
    void purgeOldReports();
    setInterval(() => void purgeOldReports(), 6 * 3600_000).unref();
  });
}
