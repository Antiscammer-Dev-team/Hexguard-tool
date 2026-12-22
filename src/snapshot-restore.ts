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
import { discordTime, type GuildStructureSnapshot } from './snapshots.js';
import { buttonEmoji, emoji } from './emojis.js';
import { canRestore } from './restore-delegates.js';

/**
 * `/snapshot list` numbers the newest snapshot as 1, including incident captures.
 * With no number, skip incident snapshots: they capture the damaged state.
 */
export function pickRestoreSnapshot<T extends { origin?: string | null }>(
  snapshots: readonly T[],
  requested: number | null,
) {
  if (requested === null) {
    return snapshots.find((item) => item.origin !== 'incident') ?? snapshots[0];
  }
  return snapshots[requested - 1];
}

/**
 * Guided restore from a structure snapshot. Non-destructive by design: it only re-creates
 * roles/channels that no longer exist and puts back role permissions and role overwrites that
 * changed. It never deletes anything created after the snapshot and never touches members.
 */

type SnapRole = GuildStructureSnapshot['roles'][number];
type SnapChannel = GuildStructureSnapshot['channels'][number];

export type RestorePlan = {
  missingRoles: SnapRole[];
  rolePermissionChanges: { role: SnapRole; current: string; currentId: string }[];
  missingChannels: SnapChannel[];
  overwriteChanges: {
    channel: SnapChannel;
    currentId: string;
    currentCount: number;
    removeIds: string[];
  }[];
  /** Snapshot role ID -> current role ID (same ID, or matched by name after a re-create). */
  roleMatch: Map<string, string>;
  /** Snapshot channel ID -> current channel ID (same ID, or matched by name/type/parent). */
  channelMatch: Map<string, string>;
};

type CurrentRole = { id: string; permissions: string; managed?: boolean; name?: string };
type CurrentChannel = {
  id: string;
  name?: string;
  type?: number;
  parent_id?: string | null;
  overwrites: { id: string; type: number; allow: string; deny: string }[];
};

const RESTORABLE_CHANNEL_TYPES = new Set<number>([
  ChannelType.GuildCategory,
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);

const overwriteKey = (o: { id: string; allow: string; deny: string }) =>
  o.id + ':' + o.allow + ':' + o.deny;

/**
 * Pure diff between a snapshot and the current structure (used by preview, apply and tests).
 * Items are matched by ID first; when the ID is gone, an unclaimed item with the same name
 * (and, for channels, the same type and parent) counts as the same item. This keeps restore
 * idempotent: re-created roles/channels get new Discord IDs but are not re-created again.
 */
export function planRestore(
  snapshot: GuildStructureSnapshot,
  guildId: string,
  roles: CurrentRole[],
  channels: CurrentChannel[],
): RestorePlan {
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const channelById = new Map(channels.map((c) => [c.id, c]));
  const snapRoleIds = new Set(snapshot.roles.map((r) => r.id));
  const snapChannelIds = new Set(snapshot.channels.map((c) => c.id));

  const roleMatch = new Map<string, string>();
  const claimedRoles = new Set<string>();
  for (const r of snapshot.roles)
    if (roleById.has(r.id)) {
      roleMatch.set(r.id, r.id);
      claimedRoles.add(r.id);
    }
  for (const r of snapshot.roles) {
    if (roleMatch.has(r.id) || r.id === guildId) continue;
    const found = roles.find(
      (c) =>
        !c.managed &&
        c.name !== undefined &&
        c.name === r.name &&
        !snapRoleIds.has(c.id) &&
        !claimedRoles.has(c.id),
    );
    if (found) {
      roleMatch.set(r.id, found.id);
      claimedRoles.add(found.id);
    }
  }

  const channelMatch = new Map<string, string>();
  const claimedChannels = new Set<string>();
  for (const c of snapshot.channels)
    if (channelById.has(c.id)) {
      channelMatch.set(c.id, c.id);
      claimedChannels.add(c.id);
    }
  // Categories first so children can match against a matched parent.
  const byCategoryFirst = [...snapshot.channels].sort(
    (a, b) =>
      Number(b.type === ChannelType.GuildCategory) - Number(a.type === ChannelType.GuildCategory),
  );
  for (const c of byCategoryFirst) {
    if (channelMatch.has(c.id)) continue;
    const parent = c.parent_id ? (channelMatch.get(c.parent_id) ?? null) : null;
    if (c.parent_id && !parent) continue; // parent itself is missing, so the child is too
    const found = channels.find(
      (x) =>
        x.name !== undefined &&
        x.name === c.name &&
        x.type === c.type &&
        (x.parent_id ?? null) === parent &&
        !snapChannelIds.has(x.id) &&
        !claimedChannels.has(x.id),
    );
    if (found) {
      channelMatch.set(c.id, found.id);
      claimedChannels.add(found.id);
    }
  }

  // Never recreate bot/integration roles: they are created by Discord when the bot joins. Older
  // snapshots lack the flag, so also skip names that match a current managed role.
  const managedNames = new Set(roles.filter((r) => r.managed && r.name).map((r) => r.name!));
  const missingRoles = snapshot.roles.filter(
    (r) => r.id !== guildId && !roleMatch.has(r.id) && !r.managed && !managedNames.has(r.name),
  );
  const rolePermissionChanges = snapshot.roles
    .filter((r) => roleMatch.has(r.id) && !roleById.get(roleMatch.get(r.id)!)!.managed)
    .filter((r) => roleById.get(roleMatch.get(r.id)!)!.permissions !== r.permissions)
    .map((role) => ({
      role,
      currentId: roleMatch.get(role.id)!,
      current: roleById.get(roleMatch.get(role.id)!)!.permissions,
    }));
  const missingChannels = snapshot.channels
    .filter((c) => RESTORABLE_CHANNEL_TYPES.has(c.type) && !channelMatch.has(c.id))
    // Categories first so children can be parented to the re-created category.
    .sort((a, b) =>
      a.type === ChannelType.GuildCategory && b.type !== ChannelType.GuildCategory
        ? -1
        : b.type === ChannelType.GuildCategory && a.type !== ChannelType.GuildCategory
          ? 1
          : a.position - b.position,
    );
  const mapRole = (id: string) => (id === guildId ? id : (roleMatch.get(id) ?? id));
  const knownRoleIds = new Set([guildId, ...roleMatch.values()]);
  const overwriteChanges = snapshot.channels
    .filter((c) => channelMatch.has(c.id))
    .flatMap((channel) => {
      const currentId = channelMatch.get(channel.id)!;
      const current = channelById
        .get(currentId)!
        .overwrites.filter((o) => o.type === OverwriteType.Role);
      const wanted = channel.overwrites
        .filter((o) => o.id === guildId || roleMatch.has(o.id))
        .map((o) => ({ ...o, id: mapRole(o.id) }));
      const want = new Set(wanted.map(overwriteKey));
      const have = new Set(current.map(overwriteKey));
      // Extra overwrites for @everyone or roles that existed at capture time are changes too
      // (e.g. a deny added later on a channel that was category-synced with no overwrites).
      const extra = current.filter(
        (o) => knownRoleIds.has(o.id) && !wanted.some((w) => w.id === o.id),
      );
      const differs = [...want].some((k) => !have.has(k)) || extra.length > 0;
      return differs
        ? [{ channel, currentId, currentCount: current.length, removeIds: extra.map((o) => o.id) }]
        : [];
    });
  return {
    missingRoles,
    rolePermissionChanges,
    missingChannels,
    overwriteChanges,
    roleMatch,
    channelMatch,
  };
}

/** Target bits for a role: removals always apply, additions only for bits Hexguard may grant. */
export function roleTarget(want: bigint, cur: bigint, canAdd: bigint) {
  return (cur & want) | (want & ~cur & canAdd);
}

/** Drop role permission changes that would change nothing because the only diffs can't be granted. */
export function actionablePlan(
  plan: RestorePlan,
  guildId: string,
  perms: { any: bigint; everyone: bigint },
): RestorePlan {
  return {
    ...plan,
    rolePermissionChanges: plan.rolePermissionChanges.filter(
      (c) =>
        roleTarget(
          BigInt(c.role.permissions),
          BigInt(c.current),
          c.role.id === guildId ? perms.everyone : perms.any,
        ) !== BigInt(c.current),
    ),
  };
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
    name: r.name,
  }));
  const channels: CurrentChannel[] = [];
  for (const c of guild.channels.cache.values()) {
    if (c.isThread() || !('permissionOverwrites' in c)) continue;
    const ch = c as GuildChannel;
    channels.push({
      id: ch.id,
      name: ch.name,
      type: ch.type,
      parent_id: ch.parentId ?? null,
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

/**
 * Bits Hexguard may put on roles/overwrites. Discord lets a bot grant any permission it holds
 * at guild level (including via @everyone); Administrator means all. Removing bits needs no
 * such check. For the @everyone role itself only bits held through Hexguard's own roles count,
 * so a restore never leaves something Hexguard could not give back (same rule as /fix).
 */
function botPermissions(guild: Guild) {
  const me = guild.members.me;
  if (!me) return { any: 0n, everyone: 0n };
  const all = me.permissions.bitfield;
  const any = (all & PermissionFlagsBits.Administrator) !== 0n ? ~0n : all;
  const everyone = grantablePermissions(
    [...me.roles.cache.values()].map((r) => ({ id: r.id, permissions: r.permissions.bitfield })),
    guild.id,
  );
  return { any, everyone };
}

export function permissionNames(bits: bigint) {
  return Object.entries(PermissionFlagsBits)
    .filter(([, bit]) => (bits & bit) !== 0n)
    .map(([name]) => name);
}

/** Bits a restore would add but Hexguard cannot grant, per snapshot item (for preview + report). */
export function skippedGrants(
  plan: RestorePlan,
  snapshot: GuildStructureSnapshot,
  guildId: string,
  perms: { any: bigint; everyone: bigint },
) {
  const out: string[] = [];
  const note = (label: string, bits: bigint) => {
    if (bits) out.push(label + ': ' + permissionNames(bits).join(', '));
  };
  for (const r of plan.missingRoles) note(r.name, BigInt(r.permissions) & ~perms.any);
  for (const c of plan.rolePermissionChanges) {
    const add = BigInt(c.role.permissions) & ~BigInt(c.current);
    note(c.role.name, add & ~(c.role.id === guildId ? perms.everyone : perms.any));
  }
  const overwriteBits = (ch: SnapChannel) =>
    ch.overwrites.reduce((acc, o) => acc | BigInt(o.allow) | BigInt(o.deny), 0n) & ~perms.any;
  for (const ch of plan.missingChannels) note(channelLabel(ch), overwriteBits(ch));
  for (const c of plan.overwriteChanges) note(channelLabel(c.channel), overwriteBits(c.channel));
  void snapshot;
  return out;
}

export function channelLabel(c: { name: string; type: number }) {
  return c.type === ChannelType.GuildCategory ? '📁 ' + c.name : '#' + c.name;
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
      value: list(plan.missingChannels.map(channelLabel)),
    },
    {
      name:
        (es ? 'Permisos de canal a restaurar' : 'Channel overwrites to restore') +
        ' (' +
        plan.overwriteChanges.length +
        ')',
      value: list(plan.overwriteChanges.map((c) => channelLabel(c.channel))),
    },
  ].map((f) => ({ name: f.name.slice(0, 256), value: f.value.slice(0, 1024) }));
}

export async function handleSnapshotRestoreCommand(i: ChatInputCommandInteraction) {
  if (!i.guild) return;
  const es = i.locale.toLowerCase().startsWith('es');
  const requested = i.options.getInteger('number');
  const snapshots = await listGuildSnapshots(i.guild.id);
  const index = requested ?? 1;
  const meta = pickRestoreSnapshot(snapshots, requested);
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
  const perms = botPermissions(i.guild);
  const fullPlan = planRestore(record.snapshot, i.guild.id, roles, channels);
  const skipped = skippedGrants(fullPlan, record.snapshot, i.guild.id, perms);
  const plan = actionablePlan(fullPlan, i.guild.id, perms);
  const when = discordTime(meta.created_at);
  if (planIsEmpty(plan)) {
    await i.editReply(
      (es
        ? 'La estructura actual ya coincide con el snapshot del ' + when + '. Nada que restaurar.'
        : 'The current structure already matches the snapshot from ' +
          when +
          '. Nothing to restore.') +
        (skipped.length
          ? (es
              ? '\n' +
                emoji('warning') +
                ' Diferencias que Hexguard no puede restaurar (no tiene estos permisos): '
              : '\n' +
                emoji('warning') +
                " Differences Hexguard can't restore (it lacks these permissions): ") +
            skipped.slice(0, 10).join('; ')
          : ''),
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
  if (skipped.length)
    embed.addFields({
      name: es
        ? emoji('warning') + ' No se restaurará (Hexguard no tiene estos permisos)'
        : emoji('warning') + " Won't be restored (Hexguard doesn't have these permissions)",
      value: skipped.slice(0, 10).join('\n').slice(0, 1024),
    });
  await i.editReply({
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(
            'snaprestore:confirm:' + meta.id + ':' + i.user.id + ':' + Date.now().toString(36),
          )
          .setLabel(es ? 'Restaurar' : 'Restore')
          .setEmoji(buttonEmoji('restore'))
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('snaprestore:cancel:' + meta.id + ':' + i.user.id)
          .setLabel(es ? 'Cancelar' : 'Cancel')
          .setEmoji(buttonEmoji('no'))
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

const PREVIEW_TTL_MS = 10 * 60 * 1000;

export async function handleSnapshotRestoreButton(i: ButtonInteraction) {
  if (!i.guild) return;
  const guild = i.guild;
  const es = i.locale.toLowerCase().startsWith('es');
  console.log(
    'Snapshot restore button ' +
      i.customId.split(':')[1] +
      ' in ' +
      i.guild.id +
      ' (rss ' +
      Math.round(process.memoryUsage().rss / 1048576) +
      ' MB)',
  );
  // Acknowledge first: Discord gives 3 s, everything else happens afterwards.
  try {
    await i.deferUpdate();
  } catch (error) {
    console.warn('Snapshot restore: could not acknowledge button:', error);
    return;
  }
  const [, action, snapshotId, actorId, ts] = i.customId.split(':');
  try {
    if (actorId !== i.user.id || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await i.followUp({
        content: es
          ? 'Solo quien abrió la vista previa puede usarla.'
          : 'Only the moderator who opened this preview can use it.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (action !== 'cancel' && !(await canRestore(i.guild, i.user.id))) {
      await i.followUp({
        content: es
          ? 'Solo el propietario o un admin de confianza puede aplicar una restauración.'
          : 'Only the server owner or a trusted admin can apply a restore.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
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
    await i.editReply({
      content: emoji('restore') + (es ? ' Restaurando…' : ' Restoring…'),
      embeds: [],
      components: [],
    });
    const record = await getGuildSnapshot(guild.id, snapshotId!);
    if (!record) throw new Error(es ? 'Snapshot no encontrado.' : 'Snapshot not found.');
    const { withGuildRollbackLock } = await import('./incident-rollback-runner.js');
    const report = await withGuildRollbackLock(guild.id, () =>
      applyRestore(guild, record.snapshot, i.user.id),
    );
    const text = formatReport(report, es);
    await i.editReply({ content: text.slice(0, 1900) }).catch(() => undefined);
    await postRaidLog(
      i.guild,
      'Hexguard · Guided restore',
      'Actor: <@' + i.user.id + '>\n' + formatReport(report, false),
      report.failures.length ? 0xe74c3c : 0x2ecc71,
    );
  } catch (error) {
    console.error('Snapshot restore failed for ' + i.guild.id + ':', error);
    const message = error instanceof Error ? error.message : 'Unexpected error';
    await i
      .editReply({
        content: (es ? 'La restauración falló: ' : 'Restore failed: ') + message,
        embeds: [],
        components: [],
      })
      .catch(() => undefined);
    await postRaidLog(
      i.guild,
      'Hexguard · Guided restore failed',
      'Actor: <@' + i.user.id + '>\n' + message,
      0xe74c3c,
    );
  }
}

export type RestoreReport = {
  rolesCreated: number;
  rolesUpdated: number;
  channelsCreated: number;
  overwritesRestored: number;
  failures: string[];
};

export function formatReport(report: RestoreReport, es: boolean) {
  return (
    (report.failures.length
      ? es
        ? 'Restauración parcial. '
        : 'Partial restore. '
      : es
        ? 'Restauración completada. '
        : 'Restore finished. ') +
    (es
      ? `Roles recreados: ${report.rolesCreated}, permisos de rol: ${report.rolesUpdated}, canales recreados: ${report.channelsCreated}, canales con permisos restaurados: ${report.overwritesRestored}.`
      : `Roles re-created: ${report.rolesCreated}, role permissions: ${report.rolesUpdated}, channels re-created: ${report.channelsCreated}, channel overwrites restored: ${report.overwritesRestored}.`) +
    (report.failures.length
      ? (es ? '\nNo se pudo: ' : '\nCould not: ') + report.failures.slice(0, 10).join('; ')
      : '')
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
  const perms = botPermissions(guild);
  const plan = planRestore(snapshot, guild.id, roles, channels);
  const grantable = perms.any;
  const failures: string[] = skippedGrants(plan, snapshot, guild.id, perms).map(
    (s) => 'not granted (Hexguard lacks it) ' + s,
  );
  const roleIdMap = new Map<string, string>(plan.roleMatch);
  const channelIdMap = new Map<string, string>(plan.channelMatch);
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

  for (const { role, current, currentId } of plan.rolePermissionChanges) {
    const live = guild.roles.cache.get(currentId);
    if (!live?.editable) {
      failures.push('role ' + role.name + ': above Hexguard');
      continue;
    }
    // Removals always apply; additions only for bits Hexguard may grant (others stay off).
    const canAdd = role.id === guild.id ? perms.everyone : perms.any;
    const want = BigInt(role.permissions);
    const cur = BigInt(current);
    const target = roleTarget(want, cur, canAdd);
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
      const parent = channel.parent_id ? (channelIdMap.get(channel.parent_id) ?? null) : null;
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
      // A server that lost boosts may no longer allow the old bitrate.
      if (channel.bitrate) options.bitrate = Math.min(channel.bitrate, guild.maximumBitrate);
      if (channel.user_limit) options.userLimit = channel.user_limit;
      if (channel.tags?.length)
        options.availableTags = channel.tags.map((tag) => ({
          name: tag.name,
          moderated: tag.moderated,
          emoji: tag.emoji_id || tag.emoji_name ? { id: tag.emoji_id, name: tag.emoji_name } : null,
        }));
      const created = await guild.channels.create(options);
      channelIdMap.set(channel.id, created.id);
      report.channelsCreated++;
    } catch (error) {
      failures.push(
        channelLabel(channel) + ': ' + (error instanceof Error ? error.message : 'error'),
      );
    }
  }

  for (const { channel, removeIds, currentId } of plan.overwriteChanges) {
    const live = guild.channels.cache.get(currentId);
    if (!live || !('permissionOverwrites' in live)) continue;
    try {
      for (const id of removeIds) await live.permissionOverwrites.delete(id, reason);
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
      failures.push(
        channelLabel(channel) + ': ' + (error instanceof Error ? error.message : 'error'),
      );
    }
  }
  return report;
}
