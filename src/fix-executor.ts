import { EmbedBuilder, PermissionFlagsBits, type Guild } from 'discord.js';
import type { FixAction, GuildSetting } from './fix.js';

export type AppliedFix =
  | { kind: 'guild-setting'; setting: GuildSetting; before: number; after: number; title: string }
  | { kind: 'role-permissions'; roleId: string; before: string; after: string; title: string };

function getGuildSetting(guild: Guild, _setting: GuildSetting): number {
  return guild.explicitContentFilter;
}
async function setGuildSetting(guild: Guild, setting: GuildSetting, value: number, reason: string) {
  return guild.setExplicitContentFilter(value as 0 | 1 | 2, reason);
}
export async function getFixLogChannel(guild: Guild, id: string) {
  const channel = await guild.channels.fetch(id);
  if (!channel || !channel.isTextBased() || !('send' in channel))
    throw new Error('El canal de registro ya no existe o no admite mensajes.');
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (
    !me
      .permissionsIn(channel)
      .has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
  )
    throw new Error(
      'El bot necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal de registro.',
    );
  return channel as typeof channel & {
    send: (payload: { embeds: EmbedBuilder[] }) => Promise<unknown>;
  };
}
export async function applyFixAction(
  guild: Guild,
  action: FixAction,
  userId: string,
): Promise<AppliedFix> {
  const reason = 'Hexguard: cambio confirmado por ' + userId;
  if (action.kind === 'guild-setting') {
    const current = getGuildSetting(guild, action.setting);
    if (current !== action.before)
      throw new Error('El ajuste cambió desde la vista previa. Ejecuta /fix de nuevo.');
    await setGuildSetting(guild, action.setting, action.after, reason);
    return {
      kind: 'guild-setting',
      setting: action.setting,
      before: action.before,
      after: action.after,
      title: action.title,
    };
  }
  const members = await membersForCheck(guild);
  const role = await guild.roles.fetch(action.roleId);
  if (!role) throw new Error('El rol ya no existe.');
  // Discord's own rule: Manage Roles only reaches roles below your highest one.
  if (userId !== guild.ownerId && role.id !== guild.id) {
    const actor = members.get(userId) ?? (await guild.members.fetch(userId));
    if (actor.roles.highest.position <= role.position)
      throw new Error(
        'Ese rol está a la altura del tuyo o por encima; pide a alguien con un rol superior que lo confirme. / That role is at or above your highest role; ask someone above it to confirm.',
      );
  }
  const owner = members.get(guild.ownerId) ?? (await guild.members.fetch(guild.ownerId));
  // Everyone (owner included) has @everyone, so the owner-role guard must not apply to it.
  if (role.id !== guild.id && owner.roles.cache.has(role.id))
    throw new Error('Protección: no se pueden retirar permisos de un rol asignado al propietario.');
  const humans = [...members.values()].filter((member) => !member.user.bot);
  const assignedHumans = humans.filter((member) => member.roles.cache.has(role.id)).length;
  const broad =
    role.id === guild.id || (humans.length > 0 && assignedHumans / humans.length >= 0.25);
  if (!broad)
    throw new Error('El rol ya no cumple el umbral de alcance amplio; vuelve a ejecutar /fix.');
  const topHumanRole = guild.roles.cache
    .filter(
      (candidate) =>
        !candidate.managed && humans.some((member) => member.roles.cache.has(candidate.id)),
    )
    .sort((a, b) => b.position - a.position)
    .first();
  if (topHumanRole?.id === role.id && role.permissions.has(PermissionFlagsBits.Administrator))
    throw new Error(
      'Protección: no se puede retirar Administrator al rol humano de mayor jerarquía.',
    );
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles) || !role.editable)
    throw new Error(
      'El bot necesita Gestionar roles y una jerarquía superior al rol seleccionado.',
    );
  // Only remove what Hexguard itself holds: Discord refuses to re-grant a permission the bot
  // lacks, so removing it would make Undo impossible (50013 Missing Permissions).
  const grantable = botGrantable(guild, me as never);
  const restorable = action.permissions.filter(
    (name) => (grantable & PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]) !== 0n,
  );
  const notRestorable = action.permissions.filter((name) => !restorable.includes(name));
  if (!restorable.length)
    throw new Error(
      'Hexguard no tiene ' +
        notRestorable.join(', ') +
        ', así que no podría deshacer este cambio. Retíralo manualmente o concede ese permiso al bot. / Hexguard lacks ' +
        notRestorable.join(', ') +
        ', so it could not undo this change. Remove it manually or grant the bot that permission.',
    );
  const flags = restorable.map(
    (name) => PermissionFlagsBits[name as keyof typeof PermissionFlagsBits],
  );
  if (
    restorable.some(
      (name) =>
        !role.permissions.has(PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]),
    )
  )
    throw new Error(
      'Los permisos del rol han cambiado desde la vista previa; ejecuta /fix de nuevo.',
    );
  const before = role.permissions.bitfield;
  const after = role.permissions.remove(...flags).bitfield;
  if (before === after)
    throw new Error('Los permisos ya cambiaron desde la vista previa. Ejecuta /fix de nuevo.');
  await role.setPermissions(after, reason);
  return {
    kind: 'role-permissions',
    roleId: role.id,
    before: before.toString(),
    after: after.toString(),
    title: notRestorable.length
      ? action.title + ' (not changed, Hexguard cannot restore: ' + notRestorable.join(', ') + ')'
      : action.title,
  };
}
/** Encode an applied fix compactly for a button customId (fits in Discord's 100-char limit). */
export function encodeAppliedFix(applied: AppliedFix, userId: string): string {
  if (applied.kind === 'guild-setting')
    return ['g', applied.setting, applied.before, applied.after, userId].join(':');
  return [
    'r',
    applied.roleId,
    BigInt(applied.before).toString(36),
    BigInt(applied.after).toString(36),
    userId,
  ].join(':');
}

export function decodeAppliedFix(parts: string[]): { applied: AppliedFix; userId: string } | null {
  const snowflake = /^\d{5,25}$/;
  const [kind, a, b, c, userId] = parts;
  if (!userId || !snowflake.test(userId)) return null;
  try {
    if (kind === 'g' && a === 'explicitContentFilter') {
      const before = Number(b);
      const after = Number(c);
      if (![0, 1, 2].includes(before) || ![0, 1, 2].includes(after)) return null;
      return {
        userId,
        applied: {
          kind: 'guild-setting',
          setting: a,
          before,
          after,
          title: 'Explicit content filter',
        },
      };
    }
    if (
      kind === 'r' &&
      snowflake.test(a ?? '') &&
      /^[0-9a-z]+$/.test(b ?? '') &&
      /^[0-9a-z]+$/.test(c ?? '')
    ) {
      const toBig = (v: string) => [...v].reduce((n, ch) => n * 36n + BigInt(parseInt(ch, 36)), 0n);
      return {
        userId,
        applied: {
          kind: 'role-permissions',
          roleId: a!,
          before: toBig(b!).toString(),
          after: toBig(c!).toString(),
          title: 'Role permissions <@&' + a + '>',
        },
      };
    }
  } catch {
    return null;
  }
  return null;
}

/** Members from cache; a full fetch (gateway opcode 8) only when the cache is clearly incomplete, never fatal. */
async function membersForCheck(guild: Guild) {
  if (guild.members.cache.size >= guild.memberCount) return guild.members.cache;
  try {
    return await guild.members.fetch({ time: 10_000 });
  } catch (error) {
    console.warn('Member fetch skipped (rate limit or timeout) for ' + guild.id + ':', error);
    return guild.members.cache;
  }
}

/**
 * Permissions Hexguard can grant back after a change. Discord only lets a bot grant permissions it
 * holds; perms it gets *through @everyone* don't count, because removing them from @everyone
 * also removes them from the bot. Administrator (on a non-@everyone role) covers everything.
 */
export function grantablePermissions(
  botRoles: { id: string; permissions: bigint }[],
  everyoneRoleId: string,
): bigint {
  let bits = 0n;
  for (const role of botRoles) if (role.id !== everyoneRoleId) bits |= role.permissions;
  return (bits & PermissionFlagsBits.Administrator) !== 0n ? ~0n : bits;
}

/** Permissions in a role fix that Hexguard could give back after removing them. */
export function restorableFixPermissions(
  permissions: readonly string[],
  grantable: bigint,
): string[] {
  return permissions.filter(
    (name) =>
      (grantable & (PermissionFlagsBits[name as keyof typeof PermissionFlagsBits] ?? 0n)) !== 0n,
  );
}

/**
 * Drops role fixes where Hexguard couldn't safely remove anything (every permission is one the
 * bot couldn't restore). `grantable` null means the bot member isn't known: keep everything.
 */
export function withoutEmptyRoleFixes<T extends FixAction>(
  actions: T[],
  grantable: bigint | null,
): T[] {
  if (grantable === null) return actions;
  return actions.filter(
    (action) =>
      action.kind !== 'role-permissions' ||
      restorableFixPermissions(action.permissions, grantable).length > 0,
  );
}

/** What Hexguard can grant back in this guild, or null when its member isn't cached. */
export function guildGrantable(guild: Guild): bigint | null {
  const me = guild.members?.me;
  return me ? botGrantable(guild, me as never) : null;
}

function botGrantable(
  guild: Guild,
  me: { roles: { cache: Map<string, { id: string; permissions: { bitfield: bigint } }> } },
) {
  return grantablePermissions(
    [...me.roles.cache.values()].map((r) => ({ id: r.id, permissions: r.permissions.bitfield })),
    guild.id,
  );
}

export async function undoFixAction(guild: Guild, applied: AppliedFix, userId: string) {
  const reason = 'Hexguard: reversión confirmada por ' + userId;
  if (applied.kind === 'guild-setting') {
    if (getGuildSetting(guild, applied.setting) !== applied.after)
      throw new Error(
        'El ajuste cambió después de la corrección; no se sobrescribirá el cambio más reciente.',
      );
    await setGuildSetting(guild, applied.setting, applied.before, reason);
    return;
  }
  const members = await membersForCheck(guild);
  const role = await guild.roles.fetch(applied.roleId);
  if (!role) throw new Error('El rol ya no existe.');
  if (
    applied.before !== applied.after &&
    (BigInt(applied.before) & PermissionFlagsBits.Administrator) !== 0n
  ) {
    const owner = members.get(guild.ownerId) ?? (await guild.members.fetch(guild.ownerId));
    if (owner.roles.cache.has(role.id))
      throw new Error('Protección: no se restaurará Administrator en un rol del propietario.');
    const humans = [...members.values()].filter((member) => !member.user.bot);
    const topHumanRole = guild.roles.cache
      .filter(
        (candidate) =>
          !candidate.managed && humans.some((member) => member.roles.cache.has(candidate.id)),
      )
      .sort((a, b) => b.position - a.position)
      .first();
    if (topHumanRole?.id === role.id)
      throw new Error(
        'Protección: no se restaurará Administrator en el rol humano de mayor jerarquía.',
      );
  }
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles) || !role.editable)
    throw new Error('El bot ya no puede gestionar este rol.');
  if (role.permissions.bitfield.toString() !== applied.after)
    throw new Error(
      'Los permisos del rol cambiaron después de la corrección; no se sobrescribirán.',
    );
  // Partial restore: give back what Hexguard can grant; report the rest.
  const removed = BigInt(applied.before) & ~BigInt(applied.after);
  const grantable = botGrantable(guild, me as never);
  const missing = removed & ~grantable;
  const target = BigInt(applied.after) | (removed & grantable);
  if (target !== BigInt(applied.after)) await role.setPermissions(target, reason);
  if (missing) {
    const names = Object.entries(PermissionFlagsBits)
      .filter(([, bit]) => (missing & bit) !== 0n)
      .map(([name]) => name);
    throw new Error(
      (target !== BigInt(applied.after) ? 'Restauración parcial. ' : '') +
        'Hexguard no puede volver a conceder: ' +
        names.join(', ') +
        '. Concédelo manualmente. / ' +
        (target !== BigInt(applied.after) ? 'Partially restored. ' : '') +
        'Hexguard cannot grant back: ' +
        names.join(', ') +
        '. Restore it manually.',
    );
  }
}
