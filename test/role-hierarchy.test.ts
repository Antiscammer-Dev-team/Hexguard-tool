import { describe, expect, it } from 'vitest';
import {
  HierarchyNotifier,
  checkRoleHierarchy,
  formatHierarchyWarning,
  hierarchyInputFromSnapshot,
  type HierarchyRole,
} from '../src/role-hierarchy.js';
import { configurationCoverage } from '../src/rules/configurationCoverage.js';
import { messyGuild } from './fixtures.js';

const G = 'guild';
const BOT = 'hexguard-bot';
const everyone: HierarchyRole = {
  id: G,
  name: '@everyone',
  position: 0,
  managed: false,
  permissions: [],
};
const hex = (position: number, permissions: string[] = ['Administrator']): HierarchyRole => ({
  id: 'hex-role',
  name: 'Hexguard',
  position,
  managed: true,
  botId: BOT,
  permissions,
});
const admin: HierarchyRole = {
  id: 'admin',
  name: 'Admin',
  position: 5,
  managed: false,
  permissions: ['Administrator'],
};
const member: HierarchyRole = {
  id: 'member',
  name: 'Member',
  position: 1,
  managed: false,
  permissions: ['SendMessages'],
};
const otherBot: HierarchyRole = {
  id: 'other-bot',
  name: 'Music Bot',
  position: 6,
  managed: true,
  botId: 'music',
  permissions: ['ManageChannels'],
};
const input = (roles: HierarchyRole[], botRoleIds = ['hex-role']) => ({
  guildId: G,
  botId: BOT,
  botRoleIds,
  roles: [everyone, ...roles],
});

describe('Role hierarchy check', () => {
  it('is OK when Hexguard is on top with the permissions it needs', () => {
    const result = checkRoleHierarchy(input([hex(10), admin, member, otherBot]));
    expect(result.ok).toBe(true);
    expect(result.signature).toBe('ok');
    expect(formatHierarchyWarning(result, 'en')).toBe('');
  });

  it('flags powerful roles above Hexguard (admins and other bots) but not harmless ones', () => {
    const result = checkRoleHierarchy(input([hex(3), admin, member, otherBot]));
    expect(result.ok).toBe(false);
    expect(result.rolesAbove.map((role) => role.id)).toEqual(['other-bot', 'admin']);
    expect(result.rolesAbove[0]?.bot).toBe(true);
    expect(result.rolesAbove[1]?.administrator).toBe(true);
    const text = formatHierarchyWarning(result, 'en');
    expect(text).toContain('<@&admin>');
    expect(text).toContain('drag the Hexguard role to the top: Server Settings → Roles');
  });

  it('lists missing permissions when Hexguard is not Administrator', () => {
    const result = checkRoleHierarchy(input([hex(10, ['KickMembers', 'ManageRoles']), member]));
    expect(result.ok).toBe(false);
    expect(result.missingPermissions).toEqual(['BanMembers', 'ManageChannels', 'ViewAuditLog']);
    expect(formatHierarchyWarning(result, 'en')).toContain(
      'Missing permissions: Ban Members, Manage Channels, View Audit Log.',
    );
    expect(formatHierarchyWarning(result, 'es')).toContain('Faltan permisos: Banear miembros');
  });

  it('counts permissions granted to @everyone', () => {
    const generous = { ...everyone, permissions: ['ViewAuditLog', 'BanMembers', 'ManageChannels'] };
    const result = checkRoleHierarchy({
      guildId: G,
      botId: BOT,
      botRoleIds: ['hex-role'],
      roles: [generous, hex(10, ['KickMembers', 'ManageRoles'])],
    });
    expect(result.missingPermissions).toEqual([]);
  });

  it('treats a Hexguard with no role of its own as below every powerful role', () => {
    const result = checkRoleHierarchy(input([admin, member], []));
    expect(result.rolesAbove.map((role) => role.id)).toEqual(['admin']);
    expect(result.missingPermissions.length).toBeGreaterThan(0);
  });

  it('caps the role list in the warning', () => {
    const many = Array.from({ length: 12 }, (_, n) => ({
      id: 'r' + n,
      name: 'Mod ' + n,
      position: 20 + n,
      managed: false,
      permissions: ['KickMembers'],
    }));
    const text = formatHierarchyWarning(checkRoleHierarchy(input([hex(2), ...many])), 'en');
    expect(text).toContain('and 4 more');
  });

  it('builds the input from an audit snapshot using the audit bot id', () => {
    const g = messyGuild();
    const parsed = hierarchyInputFromSnapshot({ ...g, auditBotId: 'nobody' });
    expect(parsed?.botId).toBe('nobody');
    expect(hierarchyInputFromSnapshot({ ...g, auditBotId: undefined })).toBeNull();
  });
});

describe('Hierarchy notifier', () => {
  it('warns once per problem, again when it changes, and says fixed once', () => {
    const notifier = new HierarchyNotifier(1000);
    expect(notifier.decide(G, 'perm:|above:a', 0)).toBe('warn');
    expect(notifier.decide(G, 'perm:|above:a', 10)).toBe('none');
    expect(notifier.decide(G, 'perm:|above:a,b', 20)).toBe('warn');
    expect(notifier.decide(G, 'perm:|above:a,b', 2000)).toBe('warn');
    expect(notifier.decide(G, 'ok', 2100)).toBe('resolved');
    expect(notifier.decide(G, 'ok', 2200)).toBe('none');
  });

  it('does not re-send a warning after a restart prime', () => {
    const notifier = new HierarchyNotifier(1000);
    notifier.prime(G, 'perm:|above:a', 0);
    expect(notifier.decide(G, 'perm:|above:a', 10)).toBe('none');
    expect(notifier.decide(G, 'ok', 20)).toBe('resolved');
  });

  it('stays quiet for a server that was always fine', () => {
    const notifier = new HierarchyNotifier();
    expect(notifier.decide(G, 'ok')).toBe('none');
  });
});

describe('Audit: integration roles above staff', () => {
  it("does not flag Hexguard's own role for sitting at the top", () => {
    const g = messyGuild();
    const top = Math.max(...g.roles.map((role) => role.position)) + 1;
    const withHex = {
      ...g,
      auditBotId: BOT,
      roles: [
        ...g.roles,
        {
          id: 'hex-role',
          name: 'Hexguard',
          position: top,
          permissions: ['Administrator'],
          managed: true,
          botId: BOT,
          memberCount: 1,
        },
      ],
    };
    const finding = configurationCoverage
      .run(withHex)
      .find((f) => f.rule === 'role-hierarchy-gaps');
    expect(finding?.detail ?? '').not.toContain('Hexguard');
  });
});
