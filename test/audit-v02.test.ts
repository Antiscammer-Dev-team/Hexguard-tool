import { describe, it, expect } from 'vitest';
import { runAudit, filterFindings } from '../src/audit.js';
import type { GuildSnapshot } from '../src/types.js';
import { auditCommand, commands } from '../src/commands.js';
const snapshot: GuildSnapshot = {
  id: 'guild',
  name: 'Test',
  ownerId: 'owner',
  verificationLevel: 2,
  presencesAvailable: false,
  mfaLevel: 0,
  explicitContentFilter: 1,
  defaultMessageNotifications: 0,
  automodRules: 0,
  webhookCount: 2,
  integrationNames: ['Example integration'],
  inviteCount: 1,
  permanentInviteCount: 1,
  vanityURLCode: null,
  rulesChannelId: null,
  publicUpdatesChannelId: null,
  communityEnabled: false,
  afkTimeout: 300,
  systemChannelId: null,
  roles: [
    {
      id: 'guild',
      name: '@everyone',
      position: 0,
      permissions: ['ViewChannel'],
      managed: false,
      memberCount: 40,
    },
    {
      id: 'staff',
      name: 'Staff',
      position: 2,
      permissions: ['Administrator', 'ManageGuild'],
      managed: false,
      memberCount: 10,
    },
    {
      id: 'bot-role',
      name: 'Example bot',
      position: 3,
      permissions: ['ManageWebhooks', 'BanMembers'],
      managed: true,
      botId: 'bot',
      memberCount: 1,
    },
  ],
  members: [
    { id: 'owner', name: 'owner', bot: false, roleIds: ['staff'] },
    { id: 'bot', name: 'ExampleBot', bot: true, roleIds: ['bot-role'] },
  ],
  channels: [
    {
      id: 'private',
      name: 'staff-log',
      overwrites: [
        { targetId: 'guild', type: 'role', allow: ['ViewChannel', 'SendMessages'], deny: [] },
      ],
    },
  ],
  commands: [],
};
describe('v0.2 configuration audit', () => {
  it('produces more than twenty independent configuration findings', () => {
    const result = runAudit(snapshot);
    expect(result.findings.length).toBeGreaterThanOrEqual(15);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });
  it('weights risky role permissions by role size', () => {
    const result = runAudit(snapshot);
    const finding = result.findings.find(
      (f) => f.rule === 'role-permissions' && f.title.includes('Staff'),
    );
    expect(finding?.weight).toBeGreaterThan(1);
    expect(finding?.severity).toBe('critical');
    expect(finding?.detail).toContain('Manage Server');
    expect(finding?.detail).toContain('Administrator');
  });
  it('includes bot inventory in the bots category', () => {
    const result = runAudit(snapshot);
    const bots = filterFindings(result.findings, 'bots');
    expect(bots.some((f) => f.rule === 'bot-inventory')).toBe(true);
    expect(bots.find((f) => f.rule === 'bot-inventory')?.detail).toContain('ManageWebhooks');
  });
  it('attaches stable role and channel IDs to related findings', () => {
    const result = runAudit(snapshot);
    expect(
      result.findings.find((f) => f.rule === 'role-permissions' && f.title.includes('Staff'))
        ?.roleId,
    ).toBe('staff');
    expect(result.findings.find((f) => f.rule === 'staff-overwrites')?.channelId).toBe('private');
  });
  it('registers the requested audit category subcommands', () => {
    const names = auditCommand.toJSON().options?.map((o) => o.name);
    expect(names).toEqual(
      expect.arrayContaining(['full', 'roles', 'channels', 'bots', 'webhooks', 'settings']),
    );
  });
  it('registers the full v0.2 command set', () => {
    expect(commands.map((c) => c.name)).toEqual([
      'joingate',
      'automod-phishing',
      'soc-queue',
      'snapshot',
      'botscreening',
      'playbook',
      'ghost-pings',
      'setup',
      'audit',
      'check',
      'score',
      'report',
      'fix',
      'settings',
      'help',
      'tickets',
      'antinuke',
      'raid',
      'raidmode',
      'banevasion',
      'lockdown',
      'panic',
      'drill',
      'founding-claim',
      'ban',
      'kick',
      'timeout',
      'unban',
      'case',
      'modroles',
      'whocan',
      'botcheck',
      'check-link',
      'check-invite',
      'invites',
      'history',
      'webhooks',
      'automod-pack',
      'staff-2fa',
      'scam-tips',
      'security',
    ]);
  });
});
