import { EmbedBuilder, PermissionFlagsBits, type Guild } from 'discord.js';
import type { FixAction, GuildSetting } from './fix.js';

export type AppliedFix =
  | { kind: 'guild-setting'; setting: GuildSetting; before: number; after: number; title: string }
  | { kind: 'role-permissions'; roleId: string; before: string; after: string; title: string };

function getGuildSetting(guild: Guild, setting: GuildSetting): number {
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
  const members = await guild.members.fetch();
  const role = await guild.roles.fetch(action.roleId);
  if (!role) throw new Error('El rol ya no existe.');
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
  const flags = action.permissions.map(
    (name) => PermissionFlagsBits[name as keyof typeof PermissionFlagsBits],
  );
  if (
    action.permissions.some(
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
    title: action.title,
  };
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
  const members = await guild.members.fetch();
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
  await role.setPermissions(BigInt(applied.before), reason);
}
