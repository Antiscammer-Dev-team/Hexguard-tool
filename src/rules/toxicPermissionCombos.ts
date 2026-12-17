import type { Finding, Rule, RoleSnap, MemberSnap, GuildSnapshot } from '../types.js';

function hasPermission(role: RoleSnap | undefined, permission: string) {
  return role?.permissions.includes(permission) ?? false;
}

function botCanManageRoles(bot: MemberSnap, guild: GuildSnapshot) {
  return bot.roleIds.some((roleId) => {
    const role = guild.roles.find((candidate) => candidate.id === roleId);
    return hasPermission(role, 'ManageRoles') || hasPermission(role, 'Administrator');
  });
}

function highestRolePosition(member: MemberSnap, guild: GuildSnapshot) {
  const positions = member.roleIds.map((roleId) => {
    return guild.roles.find((role) => role.id === roleId)?.position ?? 0;
  });
  return Math.max(0, ...positions);
}

function makeFinding(title: string, detail: string, fixHint: string, roleId: string): Finding {
  return {
    rule: 'toxic-permission-combos',
    severity: 'info',
    weight: 0,
    category: 'roles',
    title,
    detail,
    fixHint,
    roleId,
  };
}

// prettier-ignore
function runToxicPermissionCombos(g: GuildSnapshot): Finding[] {
  const findings: Finding[] = [];
  const everyone = g.roles.find((role) => role.id === g.id);

  if (hasPermission(everyone, 'ManageWebhooks')) {
    findings.push({
      ...makeFinding(
        '@everyone tiene Manage Webhooks / @everyone has Manage Webhooks',
        'Cualquier miembro puede crear webhooks y suplantar a usuarios o bots, o publicar enlaces maliciosos. / Any member can create webhooks to impersonate users or bots and post malicious links.',
        'Retira Manage Webhooks de @everyone (/fix lo hace con deshacer). / Remove Manage Webhooks from @everyone (/fix does it, with undo).',
        g.id,
      ),
      severity: 'critical',
      weight: 4,
    });
  }

  const humanRoleIds = new Set(
    g.members.filter((member) => !member.bot).flatMap((member) => member.roleIds),
  );
  const humanRoles = g.roles.filter((role) => humanRoleIds.has(role.id));
  const highestHumanPosition = Math.max(0, ...humanRoles.map((role) => role.position));

  for (const role of g.roles) {
    const isHighRole = role.position >= highestHumanPosition && highestHumanPosition > 0;
    if (
      role.id !== g.id &&
      !role.managed &&
      hasPermission(role, 'ManageRoles') &&
      isHighRole
    ) {
      findings.push(
        makeFinding(
          'Manage Roles en rol alto / Manage Roles on a high role',
          `Rol ${role.name}: gestiona roles inferiores. / ` +
            `Role ${role.name}: manages lower roles.`,
          'Limita su alcance y miembros. / Limit its scope and members.',
          role.id,
        ),
      );
    }
  }

  const managingBots = g.members.filter(
    (member) => member.bot && member.id !== g.auditBotId && botCanManageRoles(member, g),
  );

  for (const bot of managingBots) {
    const botPosition = highestRolePosition(bot, g);
    for (const role of g.roles) {
      const isAssignableAdmin =
        role.id !== g.id &&
        !role.managed &&
        hasPermission(role, 'Administrator') &&
        role.position < botPosition;
      if (!isAssignableAdmin) continue;

      findings.push(
        makeFinding(
          'Bot puede asignar Administrator / Bot can assign Administrator',
          `Bot ${bot.name} está sobre ${role.name}. / Bot ${bot.name} is above ${role.name}.`,
          'Baja el rol del bot. / Move the bot role lower.',
          role.id,
        ),
      );
    }
  }

  return findings;
}

export const toxicPermissionCombos: Rule = {
  id: 'toxic-permission-combos',
  name: 'Permisos combinados peligrosos / Dangerous permission combinations',
  run: runToxicPermissionCombos,
};
