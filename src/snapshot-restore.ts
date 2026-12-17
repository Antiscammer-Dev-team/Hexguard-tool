import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildChannel,
  type GuildChannelCreateOptions,
} from 'discord.js';
import { getGuildSnapshot, listGuildSnapshots } from './dashboard-api.js';
import { grantablePermissions } from './fix-executor.js';
import { postRaidLog } from './raid-runtime.js';
import type { GuildStructureSnapshot } from './snapshots.js';

/**
 * Guided restore from a structure snapshot. Non-destructive by design: it only re-creates
 * roles/channels that no longer exist and puts back role permissions and role overwrites that
 * changed. It never deletes anything created after the snapshot and never touches members.
 */

type SnapRole = GuildStructureSnapshot['roles'][number];
type SnapChannel = GuildStructureSnapshot['channels'][number];

export type RestorePlan = {
  missingRoles: SnapRole[];
  rolePermissionChanges: { role: SnapRole; current: string }[];
  missingChannels: SnapChannel[];
  overwriteChanges: { channel: SnapChannel; currentCount: number }[];
};

type CurrentRole = { id: string; permissions: string; managed?: boolean };
type CurrentChannel = {
  id: string;
  overwrites: { id: string; type: number; allow: string; deny: string }[];
};

const RESTORABLE_CHANNEL_TYPES = new Set<number>([
  ChannelType.GuildCategory,
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.GuildForum,
]);

const overwriteKey = (o: { id: string; allow: string; deny: string }) =>
  o.id + ':' + o.allow + ':' + o.deny;

/** Pure diff between a snapshot and the current structure (used by preview, apply and tests). */
export function planRestore(
  snapshot: GuildStructureSnapshot,
  guildId: string,
  roles: CurrentRole[],
  channels: CurrentChannel[],
): RestorePlan {
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const channelById = new Map(channels.map((c) => [c.id, c]));
  const missingRoles = snapshot.roles.filter((r) => r.id !== guildId && !roleById.has(r.id));
  const rolePermissionChanges = snapshot.roles
    .filter((r) => roleById.has(r.id) && !roleById.get(r.id)!.managed)
    .filter((r) => roleById.get(r.id)!.permissions !== r.permissions)
    .map((role) => ({ role, current: roleById.get(role.id)!.permissions }));
  const missingChannels = snapshot.channels
    .filter((c) => RESTORABLE_CHANNEL_TYPES.has(c.type) && !channelById.has(c.id))
    // Categories first so children can be parented to the re-created category.
    .sort((a, b) =>
      a.type === ChannelType.GuildCategory && b.type !== ChannelType.GuildCategory
        ? -1
        : b.type === ChannelType.GuildCategory && a.type !== ChannelType.GuildCategory
          ? 1
          : a.position - b.position,
    );
  const overwriteChanges = snapshot.channels
    .filter((c) => channelById.has(c.id))
    .flatMap((channel) => {
      const current = channelById
        .get(channel.id)!
        .overwrites.filter((o) => o.type === OverwriteType.Role);
      const want = new Set(channel.overwrites.map(overwriteKey));
      const have = new Set(current.map(overwriteKey));
      const differs = [...want].some((k) => !have.has(k));
      return differs ? [{ channel, currentCount: current.length }] : [];
    });
  return { missingRoles, rolePermissionChanges, missingChannels, overwriteChanges };
}

export function planIsEmpty(plan: RestorePlan) {
  return (
    !plan.missingRoles.length &&
    !plan.rolePermissionChanges.length &&
    !plan.missingChannels.length &&
    !plan.overwriteChanges.length
  );
}

function currentStructure(guild: Guild) {
  const roles: CurrentRole[] = [...guild.roles.cache.values()].map((r) => ({
    id: r.id,
    permissions: r.permissions.bitfield.toString(),
    managed: r.managed,
  }));
  const channels: CurrentChannel[] = [];
  for (const c of guild.channels.cache.values()) {
    if (c.isThread() || !('permissionOverwrites' in c)) continue;
    const ch = c as GuildChannel;
    channels.push({
      id: ch.id,
      overwrites: [...ch.permissionOverwrites.cache.values()].map((o) => ({
        id: o.id,
        type: o.type,
        allow: o.allow.bitfield.toString(),
        deny: o.deny.bitfield.toString(),
      })),
    });
  }
  return { roles, channels };
}

function botGrantable(guild: Guild) {
  const me = guild.members.me;
  if (!me) return 0n;
  return grantablePermissions(
    [...me.roles.cache.values()].map((r) => ({ id: r.id, permissions: r.permissions.bitfield })),
    guild.id,
  );
}

function summarize(plan: RestorePlan, es: boolean) {
  const list = (items: string[]) =>
    items.length
      ? items.slice(0, 15).join(', ') + (items.length > 15 ? ' (+' + (items.length - 15) + ')' : '')
      : '—';
  return [
    {
      name: (es ? 'Roles a recrear' : 'Roles to re-create') + ' (' + plan.missingRoles.length + ')',
      value: list(plan.missingRoles.map((r) => r.name)),
    },
    {
      name:
        (es ? 'Permisos de rol a restaurar' : 'Role permissions to restore') +
        ' (' +
        plan.rolePermissionChanges.length +
        ')',
      value: list(plan.rolePermissionChanges.map((c) => c.role.name)),
    },
    {
      name:
        (es ? 'Canales a recrear' : 'Channels to re-create') +
        ' (' +
        plan.missingChannels.length +
        ')',
      value: list(plan.missingChannels.map((c) => '#' + c.name)),
    },
    {
      name:
        (es ? 'Permisos de canal a restaurar' : 'Channel overwrites to restore') +
        ' (' +
        plan.overwriteChanges.length +
        ')',
      value: list(plan.overwriteChanges.map((c) => '#' + c.channel.name)),
    },
  ].map((f) => ({ name: f.name.slice(0, 256), value: f.value.slice(0, 1024) }));
}

export async function handleSnapshotRestoreCommand(i: ChatInputCommandInteraction) {
  if (!i.guild) return;
  const es = i.locale.toLowerCase().startsWith('es');
  const index = i.options.getInteger('number') ?? 1;
  const snapshots = await listGuildSnapshots(i.guild.id);
  const meta = snapshots[index - 1];
  if (!meta) {
    await i.editReply(
      es
        ? 'No hay snapshot número ' + index + '. Usa /snapshot list.'
        : 'There is no snapshot number ' + index + '. Use /snapshot list.',
    );
    return;
  }
  const record = await getGuildSnapshot(i.guild.id, meta.id);
  if (!record) throw new Error('Snapshot not found.');
  await Promise.all([i.guild.roles.fetch(), i.guild.channels.fetch()]);
  const { roles, channels } = currentStructure(i.guild);
  const plan = planRestore(record.snapshot, i.guild.id, roles, channels);
  const when = new Date(meta.created_at).toLocaleString(es ? 'es-ES' : 'en-US');
  if (planIsEmpty(plan)) {
    await i.editReply(
      es
        ? 'La estructura actual ya coincide con el snapshot del ' + when + '. Nada que restaurar.'
        : 'The current structure already matches the snapshot from ' +
            when +
            '. Nothing to restore.',
    );
    return;
  }
  const embed = new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle(es ? 'Hexguard · Restauración guiada' : 'Hexguard · Guided restore')
    .setDescription(
      (es
        ? 'Vista previa desde el snapshot del ' +
          when +
          '. Nada ha cambiado todavía.\nSolo se recrea lo que falta y se restauran permisos; no se borra nada creado después ni se toca a los miembros. Los permisos que Hexguard no tiene se omiten.'
        : 'Preview from the snapshot taken ' +
          when +
          '. Nothing has changed yet.\nOnly missing items are re-created and permissions put back; nothing created later is deleted and members are not touched. Permissions Hexguard lacks are skipped.'
      ).slice(0, 4000),
    )
    .addFields(summarize(plan, es));
  await i.editReply({
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(
            'snaprestore:confirm:' + meta.id + ':' + i.user.id + ':' + Date.now().toString(36),
          )
          .setLabel(es ? 'Restaurar' : 'Restore')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('snaprestore:cancel:' + meta.id + ':' + i.user.id)
          .setLabel(es ? 'Cancelar' : 'Cancel')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

const PREVIEW_TTL_MS = 10 * 60 * 1000;

export async function handleSnapshotRestoreButton(i: ButtonInteraction) {
  if (!i.guild) return;
  const es = i.locale.toLowerCase().startsWith('es');
  const [, action, snapshotId, actorId, ts] = i.customId.split(':');
  if (actorId !== i.user.id || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({
      content: es
        ? 'Solo quien abrió la vista previa puede usarla.'
        : 'Only the moderator who opened this preview can use it.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.deferUpdate();
  if (action === 'cancel') {
    await i.editReply({
      content: es ? 'Restauración cancelada.' : 'Restore cancelled.',
      embeds: [],
      components: [],
    });
    return;
  }
  if (!ts || Date.now() - parseInt(ts, 36) > PREVIEW_TTL_MS) {
    await i.editReply({
      content: es
        ? 'La vista previa ha caducado. Ejecuta /snapshot restore de nuevo.'
        : 'This preview expired. Run /snapshot restore again.',
      embeds: [],
      components: [],
    });
    return;
  }
  const record = await getGuildSnapshot(i.guild.id, snapshotId!);
  if (!record) throw new Error('Snapshot not found.');
  const report = await applyRestore(i.guild, record.snapshot, i.user.id);
  const text =
    (es ? 'Restauración completada. ' : 'Restore finished. ') +
    (es
      ? `Roles recreados: ${report.rolesCreated}, permisos de rol: ${report.rolesUpdated}, canales recreados: ${report.channelsCreated}, canales con permisos restaurados: ${report.overwritesRestored}.`
      : `Roles re-created: ${report.rolesCreated}, role permissions: ${report.rolesUpdated}, channels re-created: ${report.channelsCreated}, channel overwrites restored: ${report.overwritesRestored}.`) +
    (report.failures.length
      ? (es ? '\nNo se pudo: ' : '\nCould not: ') + report.failures.slice(0, 10).join('; ')
      : '');
  await i.editReply({ content: text.slice(0, 1900), embeds: [], components: [] });
  await postRaidLog(
    i.guild,
    'Hexguard · Guided restore',
    'Actor: <@' + i.user.id + '>\n' + text,
    report.failures.length ? 0xe74c3c : 0x2ecc71,
  );
}

export async function applyRestore(
  guild: Guild,
  snapshot: GuildStructureSnapshot,
  actorId: string,
) {
  const reason = 'Hexguard guided restore by ' + actorId;
  await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
  const { roles, channels } = currentStructure(guild);
  const plan = planRestore(snapshot, guild.id, roles, channels);
  const grantable = botGrantable(guild);
  const failures: string[] = [];
  const roleIdMap = new Map<string, string>();
  const channelIdMap = new Map<string, string>();
  const report = {
    rolesCreated: 0,
    rolesUpdated: 0,
    channelsCreated: 0,
    overwritesRestored: 0,
    failures,
  };

  for (const role of plan.missingRoles) {
    try {
      const created = await guild.roles.create({
        name: role.name,
        color: role.color,
        hoist: role.hoist,
        mentionable: role.mentionable,
        permissions: BigInt(role.permissions) & grantable,
        reason,
      });
      roleIdMap.set(role.id, created.id);
      report.rolesCreated++;
    } catch (error) {
      failures.push(
        'role ' + role.name + ': ' + (error instanceof Error ? error.message : 'error'),
      );
    }
  }

  for (const { role, current } of plan.rolePermissionChanges) {
    const live = guild.roles.cache.get(role.id);
    if (!live?.editable) {
      failures.push('role ' + role.name + ': above Hexguard');
      continue;
    }
    // Only change bits Hexguard can grant; keep the others as they are now.
    const target = (BigInt(current) & ~grantable) | (BigInt(role.permissions) & grantable);
    if (target === BigInt(current)) continue;
    try {
      await live.setPermissions(target, reason);
      report.rolesUpdated++;
    } catch (error) {
      failures.push(
        'role ' + role.name + ': ' + (error instanceof Error ? error.message : 'error'),
      );
    }
  }

  const mapOverwrites = (overwrites: SnapChannel['overwrites']) =>
    overwrites
      .map((o) => ({ ...o, id: o.id === guild.id ? o.id : (roleIdMap.get(o.id) ?? o.id) }))
      .filter((o) => guild.roles.cache.has(o.id))
      .map((o) => ({
        id: o.id,
        type: OverwriteType.Role,
        allow: BigInt(o.allow) & grantable,
        deny: BigInt(o.deny) & grantable,
      }));

  for (const channel of plan.missingChannels) {
    try {
      const parent = channel.parent_id
        ? (channelIdMap.get(channel.parent_id) ??
          (guild.channels.cache.has(channel.parent_id) ? channel.parent_id : null))
        : null;
      const options: GuildChannelCreateOptions = {
        name: channel.name,
        type: channel.type as GuildChannelCreateOptions['type'],
        parent,
        nsfw: channel.nsfw,
        permissionOverwrites: mapOverwrites(channel.overwrites),
        reason,
      };
      if (channel.topic) options.topic = channel.topic;
      if (channel.slowmode) options.rateLimitPerUser = channel.slowmode;
      const created = await guild.channels.create(options);
      channelIdMap.set(channel.id, created.id);
      report.channelsCreated++;
    } catch (error) {
      failures.push('#' + channel.name + ': ' + (error instanceof Error ? error.message : 'error'));
    }
  }

  for (const { channel } of plan.overwriteChanges) {
    const live = guild.channels.cache.get(channel.id);
    if (!live || !('permissionOverwrites' in live)) continue;
    try {
      // Put back the snapshot's role overwrites; member overwrites and roles not in the snapshot stay.
      for (const o of mapOverwrites(channel.overwrites)) {
        await live.permissionOverwrites.edit(
          o.id,
          Object.fromEntries([
            ...Object.entries(PermissionFlagsBits)
              .filter(([, bit]) => (o.allow & bit) !== 0n)
              .map(([name]) => [name, true]),
            ...Object.entries(PermissionFlagsBits)
              .filter(([, bit]) => (o.deny & bit) !== 0n)
              .map(([name]) => [name, false]),
            ...Object.entries(PermissionFlagsBits)
              .filter(([, bit]) => ((o.allow | o.deny) & bit) === 0n && (grantable & bit) !== 0n)
              .map(([name]) => [name, null]),
          ]),
          { reason, type: OverwriteType.Role },
        );
      }
      report.overwritesRestored++;
    } catch (error) {
      failures.push('#' + channel.name + ': ' + (error instanceof Error ? error.message : 'error'));
    }
  }
  return report;
}
