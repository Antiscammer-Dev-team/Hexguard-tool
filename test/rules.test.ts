import { describe, it, expect } from 'vitest';
import { messyGuild, cleanGuild } from './fixtures.js';
import { runAudit, calculateScore } from '../src/audit.js';
import { RULES } from '../src/rules/index.js';
import { botAdministrator } from '../src/rules/botAdministrator.js';
import { botRoleAboveAdmin } from '../src/rules/botRoleAboveAdmin.js';
import { everyoneDangerous } from '../src/rules/everyoneDangerous.js';
import { exposedStaffChannels } from '../src/rules/exposedStaffChannels.js';
import { botBloat } from '../src/rules/botBloat.js';
import { offlineBots } from '../src/rules/offlineBots.js';
import { configurationCoverage } from '../src/rules/configurationCoverage.js';
import { toxicPermissionCombos } from '../src/rules/toxicPermissionCombos.js';
describe('Auditoría de configuración', () => {
  const g = messyGuild();
  it('incluye las reglas base y la cobertura ampliada', () => {
    expect(RULES).toHaveLength(5);
    expect(RULES.some((r) => r.id === 'configuration-coverage')).toBe(true);
  });
  it('detecta bot administrador', () =>
    expect(botAdministrator.run(g)[0].severity).toBe('critical'));
  it('compara rol gestionado del bot con admin humano', () => {
    expect(botRoleAboveAdmin.run(g)[0].title).toContain('Security Core');
    const x = {
      ...g,
      roles: g.roles.map((r) => (r.id === 'sec' ? { ...r, botId: undefined } : r)),
    };
    expect(botRoleAboveAdmin.run(x).some((f) => f.severity === 'critical')).toBe(false);
  });
  it('detecta permisos peligrosos en everyone', () =>
    expect(everyoneDangerous.run(g)[0].severity).toBe('critical'));
  it('detecta staff visible', () =>
    expect(exposedStaffChannels.run(g)[0].detail).toContain('#staff-logs'));
  it('detecta bots duplicados y exceso', () => {
    const t = botBloat.run(g).map((f) => f.title);
    expect(t).toContain('5 bots para 2 humanos');
    expect(t.some((x) => x.includes('moderación'))).toBe(true);
  });
  it('excluye Hexguard', () => {
    const x = {
      ...g,
      members: [...g.members, { id: 'hex', name: 'Hexguard', bot: true, roleIds: [] }],
    };
    expect(botBloat.run(x).some((f) => f.title === '5 bots para 2 humanos')).toBe(true);
  });
  it('omite offline sin presencias', () => expect(offlineBots.run(cleanGuild())).toEqual([]));
  it('servidor de referencia sin riesgos puntúa 100', () =>
    expect(runAudit(cleanGuild()).score).toBe(100));
  it('aísla fallos de reglas', () =>
    expect(
      runAudit(cleanGuild(), [
        {
          id: 'x',
          name: 'rota',
          run() {
            throw Error('boom');
          },
        },
      ]).findings[0].title,
    ).toContain('No comprobado'));
  it('agrupa los permisos sensibles de un rol vacío en un hallazgo informativo', () => {
    const base = cleanGuild();
    const admin = {
      id: 'empty-admin',
      name: 'Small Admin',
      position: 10,
      permissions: [
        'ManageGuild',
        'ManageRoles',
        'ManageChannels',
        'MentionEveryone',
        'BanMembers',
      ],
      managed: false,
      memberCount: 0,
    };
    const findings = configurationCoverage.run({ ...base, roles: [...base.roles, admin] });
    const roleFindings = findings.filter(
      (f) => f.rule === 'role-permissions' && f.title.includes('Admin'),
    );
    expect(roleFindings).toHaveLength(1);
    expect(roleFindings[0].severity).toBe('info');
    expect(roleFindings[0].detail).toContain('Manage Server');
    expect(roleFindings[0].detail).toContain('Ban Members');
  });
  it('no clasifica changelog ni release-notes como staff y permite anuncios de solo lectura', () => {
    const base = cleanGuild();
    const g = {
      ...base,
      roles: base.roles.map((r) => (r.id === base.id ? { ...r, permissions: ['ViewChannel'] } : r)),
      channels: [
        { id: 'ch', name: 'changelog', overwrites: [] },
        { id: 'rn', name: 'release-notes', overwrites: [] },
        { id: 'st', name: 'staff', overwrites: [] },
      ],
    };
    const findings = configurationCoverage.run(g).filter((f) => f.rule === 'staff-overwrites');
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('ok');
  });
  it('marca mod-logs solo si @everyone puede verlo y escribir', () => {
    const base = cleanGuild();
    const g = {
      ...base,
      roles: base.roles.map((r) =>
        r.id === base.id ? { ...r, permissions: ['ViewChannel', 'SendMessages'] } : r,
      ),
      channels: [{ id: 'st', name: 'mod-logs', overwrites: [] }],
    };
    const finding = configurationCoverage.run(g).find((f) => f.rule === 'staff-overwrites');
    expect(finding?.severity).toBe('critical');
  });
  it('clasifica la ausencia de 2FA como aviso', () => {
    const finding = configurationCoverage
      .run({ ...cleanGuild(), mfaLevel: 0 })
      .find((f) => f.rule === 'moderator-2fa');
    expect(finding?.severity).toBe('warning');
  });
  it('fixture realista con Admin vacío, changelog de solo lectura y sin 2FA supera 70 puntos', () => {
    const base = cleanGuild();
    const admin = {
      id: 'empty-admin',
      name: 'Small Admin',
      position: 10,
      permissions: [
        'ManageGuild',
        'ManageRoles',
        'ManageChannels',
        'MentionEveryone',
        'BanMembers',
      ],
      managed: false,
      memberCount: 0,
    };
    const g = {
      ...base,
      mfaLevel: 0,
      roles: [...base.roles, admin],
      channels: [{ id: 'ch', name: 'changelog', overwrites: [] }],
    };
    const result = runAudit(g);
    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(
      result.findings.filter((f) => f.rule === 'staff-overwrites' && f.severity !== 'ok'),
    ).toHaveLength(0);
    expect(
      result.findings.filter((f) => f.rule === 'role-permissions' && f.title.includes('Admin')),
    ).toHaveLength(1);
  });
  it('limita la penalización de avisos por categoría', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      rule: 'minor-' + i,
      severity: 'warning' as const,
      title: 'minor ' + i,
      detail: '',
      category: 'settings' as const,
    }));
    expect(calculateScore(many)).toBeGreaterThanOrEqual(80);
  });

  it('no duplica las comprobaciones de administrador, jerarquía o canales', () => {
    const ids = RULES.map((rule) => rule.id);
    expect(ids).not.toContain('bot-admin');
    expect(ids).not.toContain('bot-role-above-admin');
    expect(ids.filter((id) => id === 'configuration-coverage')).toHaveLength(1);
  });
  it('usa títulos únicos en el resultado final', () => {
    const result = runAudit(messyGuild());
    const titles = result.findings.map((f) => f.title.toLocaleLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
  });
  it('un servidor sano realista no baja de 75 por recomendaciones ni checks no disponibles', () => {
    const base = cleanGuild();
    const healthy = {
      ...base,
      mfaLevel: 0,
      webhookCount: undefined,
      automodRules: undefined,
      integrationNames: undefined,
      inviteCount: undefined,
      vanityURLCode: null,
      communityEnabled: false,
      rulesChannelId: null,
      publicUpdatesChannelId: null,
      systemChannelId: null,
      afkTimeout: 60,
      defaultMessageNotifications: 0,
      roles: [
        ...base.roles,
        {
          id: 'admin-empty',
          name: 'Small Admin',
          position: 9,
          permissions: [
            'Administrator',
            'ManageGuild',
            'ManageRoles',
            'ManageChannels',
            'MentionEveryone',
            'BanMembers',
          ],
          managed: false,
          memberCount: 0,
        },
      ],
      channels: [
        {
          id: 'changelog',
          name: 'changelog',
          overwrites: [
            {
              targetId: base.id,
              type: 'role' as const,
              allow: ['ViewChannel'],
              deny: ['SendMessages'],
            },
          ],
        },
      ],
    };
    const result = runAudit(healthy);
    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(result.findings.filter((f) => f.severity === 'critical')).toHaveLength(0);
  });
  it('ignora pesos negativos y limita el peso máximo', () => {
    const findings = [
      {
        rule: 'x',
        severity: 'critical' as const,
        title: 'A',
        detail: '',
        category: 'roles' as const,
        weight: 999,
      },
      {
        rule: 'y',
        severity: 'critical' as const,
        title: 'B',
        detail: '',
        category: 'roles' as const,
        weight: -10,
      },
    ];
    // roles cap 35 + uncapped critical extra (3×3 + 3×1)
    expect(calculateScore(findings)).toBe(53);
  });
  it('la severidad info no reduce la nota', () => {
    expect(
      calculateScore([
        { rule: 'x', severity: 'info', title: 'Info', detail: '', category: 'roles', weight: 15 },
      ]),
    ).toBe(100);
  });
  it('limita roles a 35 puntos y respeta los topes por categoría', () => {
    const findings = Array.from({ length: 50 }, (_, i) => ({
      rule: 'r' + i,
      severity: 'critical' as const,
      title: 'Role ' + i,
      detail: '',
      category: 'roles' as const,
      weight: 3,
    }));
    expect(calculateScore(findings)).toBe(0);
  });
  it('cada crítico adicional baja la nota aunque la categoría esté al tope', () => {
    const crit = (i: number) => ({
      rule: 'c' + i,
      severity: 'critical' as const,
      title: 'C' + i,
      detail: '',
      category: 'roles' as const,
      weight: 3,
    });
    const three = calculateScore([0, 1, 2].map(crit));
    const four = calculateScore([0, 1, 2, 3].map(crit));
    expect(four).toBeLessThan(three);
  });
  it('un crítico abierto limita la nota a 69', () => {
    expect(
      calculateScore([
        {
          rule: 'x',
          severity: 'critical',
          title: 'X',
          detail: '',
          category: 'webhooks',
          weight: 1,
        },
      ]),
    ).toBe(69);
  });
  it('los avisos siguen limitados por categoría', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      rule: 'w' + i,
      severity: 'warning' as const,
      title: 'w',
      detail: '',
      category: 'webhooks' as const,
    }));
    expect(calculateScore(many)).toBe(90);
  });
  it('convierte excepciones de reglas en información sin penalización', () => {
    const result = runAudit(cleanGuild(), [
      {
        id: 'denied',
        name: 'webhooks',
        run() {
          throw new Error('Missing Access');
        },
      },
    ]);
    expect(result.findings[0].severity).toBe('info');
    expect(result.score).toBe(100);
  });
});

describe('Combinaciones tóxicas de permisos', () => {
  it('informa si @everyone tiene Manage Webhooks', () => {
    const base = cleanGuild();
    const everyone = {
      ...base.roles[0],
      permissions: [...base.roles[0].permissions, 'ManageWebhooks'],
    };
    const findings = toxicPermissionCombos.run({
      ...base,
      roles: [everyone, ...base.roles.slice(1)],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('critical');
    expect(findings[0].fixHint).toContain('Remove Manage Webhooks');
  });

  it('reports @everyone + Manage Webhooks only once and offers a /fix', async () => {
    const { buildFixActions } = await import('../src/fix.js');
    const base = cleanGuild();
    const everyone = {
      ...base.roles[0],
      permissions: [...base.roles[0].permissions, 'ManageWebhooks'],
    };
    const owner = base.members.find((m) => m.id === base.ownerId);
    const guild = {
      ...base,
      roles: [everyone, ...base.roles.slice(1)],
      members: base.members.map((m) =>
        m === owner ? { ...m, roleIds: [...m.roleIds, base.id] } : m,
      ),
    };
    const result = runAudit(guild);
    const mentions = result.findings.filter(
      (f) => f.severity !== 'ok' && f.roleId === base.id && /Webhook/i.test(f.title + f.detail),
    );
    expect(mentions).toHaveLength(1);
    expect(mentions[0].severity).toBe('critical');
    expect(buildFixActions(guild).some((a) => a.id === 'role-' + base.id)).toBe(true);
  });

  it('informa sobre Manage Roles en la parte alta de la jerarquía humana', () => {
    const base = cleanGuild();
    const roles = base.roles.map((role) =>
      role.id === 'a' ? { ...role, permissions: ['ManageRoles'], position: 8 } : role,
    );
    const findings = toxicPermissionCombos.run({ ...base, roles });
    expect(findings.some((finding) => finding.title.includes('Manage Roles'))).toBe(true);
  });

  it('detecta un rol Administrator que un bot con Manage Roles puede asignar', () => {
    const base = cleanGuild();
    const roles = [
      ...base.roles,
      {
        id: 'bot-manager',
        name: 'Bot Manager',
        position: 9,
        permissions: ['ManageRoles'],
        managed: true,
        botId: 'b2',
        memberCount: 1,
      },
      {
        id: 'assignable-admin',
        name: 'Assignable Admin',
        position: 6,
        permissions: ['Administrator'],
        managed: false,
        memberCount: 0,
      },
    ];
    const members = [
      ...base.members,
      { id: 'b2', name: 'Role Bot', bot: true, roleIds: [base.id, 'bot-manager'] },
    ];
    const findings = toxicPermissionCombos.run({ ...base, roles, members });
    expect(findings.some((finding) => finding.roleId === 'assignable-admin')).toBe(true);
  });

  it('no genera hallazgos si los permisos peligrosos no forman una combinación', () => {
    expect(toxicPermissionCombos.run(cleanGuild())).toEqual([]);
  });

  it('@everyone + Manage Webhooks es crítico y reduce la puntuación; el resto sigue informativo', () => {
    const base = cleanGuild();
    const everyone = {
      ...base.roles[0],
      permissions: [...base.roles[0].permissions, 'ManageWebhooks'],
    };
    const findings = toxicPermissionCombos.run({
      ...base,
      roles: [everyone, ...base.roles.slice(1)],
    });
    const others = findings.filter((finding) => finding.roleId !== base.id);
    expect(others.every((finding) => finding.severity === 'info' && finding.weight === 0)).toBe(
      true,
    );
    expect(calculateScore(findings)).toBeLessThan(100);
  });
});

describe('Requisito de 2FA para moderación', () => {
  it('enumera roles con permisos peligrosos cuando el servidor no exige 2FA', () => {
    const base = cleanGuild();
    const moderator = {
      id: 'mod-team',
      name: 'Senior Moderators',
      position: 7,
      permissions: ['ManageRoles', 'BanMembers', 'ModerateMembers'],
      managed: false,
      memberCount: 2,
    };
    const result = configurationCoverage.run({
      ...base,
      mfaLevel: 0,
      roles: [...base.roles, moderator],
    });
    const finding = result.find((entry) => entry.rule === 'moderator-2fa');
    expect(finding?.severity).toBe('warning');
    expect(finding?.detail).toContain('Senior Moderators');
    expect(finding?.detail).toContain('Manage Roles');
    expect(finding?.detail).toContain('Ban Members');
  });

  it('no afirma que falte 2FA si el nivel de autenticación no está disponible', () => {
    const base = cleanGuild();
    const result = configurationCoverage.run({ ...base, mfaLevel: undefined });
    const finding = result.find((entry) => entry.rule === 'moderator-2fa');
    expect(finding?.title).toContain('No se pudo comprobar');
    expect(finding?.detail).toContain('Authentication level unavailable');
  });

  it('mantiene un único aviso 2FA aunque enumere varios roles', () => {
    const base = cleanGuild();
    const moderator = {
      id: 'mod-team',
      name: 'Senior Moderators',
      position: 7,
      permissions: ['ManageRoles'],
      managed: false,
      memberCount: 2,
    };
    const findings = configurationCoverage
      .run({
        ...base,
        mfaLevel: 0,
        roles: [...base.roles, moderator],
      })
      .filter((entry) => entry.rule === 'moderator-2fa');
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].weight).toBeUndefined();
  });
});

describe('role-permissions severity (community report)', () => {
  const base = () => {
    const g = messyGuild();
    g.roles.push(
      {
        id: 'hexbot',
        name: 'Hexguard',
        position: 9,
        permissions: ['ManageGuild', 'ManageWebhooks'],
        managed: true,
        botId: 'hex',
        memberCount: 1,
      },
      {
        id: 'small-admin',
        name: 'Small Admin',
        position: 7,
        permissions: ['Administrator'],
        managed: false,
        memberCount: 1,
      },
    );
    return g;
  };
  const find = (g: ReturnType<typeof messyGuild>, name: string) =>
    configurationCoverage
      .run(g)
      .find((f) => f.rule === 'role-permissions' && f.title.includes(name));
  it('treats a managed bot role (incl. Hexguard) as an integration: info only', () => {
    const f = find(base(), 'Hexguard');
    expect(f?.severity).toBe('info');
    expect(f?.detail).toContain('integración');
  });
  it('does not penalize a 1-person admin role in a tiny server', () => {
    expect(find(base(), 'Small Admin')?.severity).toBe('info');
  });
  it('still flags Administrator granted to many people as critical', () => {
    const g = base();
    const role = g.roles.find((r) => r.id === 'small-admin')!;
    role.memberCount = 3;
    for (const id of ['x1', 'x2', 'x3'])
      g.members.push({ id, name: id, bot: false, roleIds: [g.id, 'small-admin'] });
    expect(find(g, 'Small Admin')?.severity).toBe('critical');
  });
});

describe('invites, webhooks and 2FA list (community report 2)', () => {
  const g0 = () => {
    const g = messyGuild();
    g.mfaLevel = 0;
    g.roles.push({
      id: 'disb',
      name: 'DISBOARD.org',
      position: 3,
      permissions: ['ManageChannels'],
      managed: true,
      botId: 'd1',
      memberCount: 1,
    });
    return g;
  };
  const run = (g: ReturnType<typeof messyGuild>) =>
    runAudit(g, undefined, undefined, 'en').findings;
  it('treats owner and listing-bot permanent invites as official info, listing each', () => {
    const g = g0();
    g.inviteCount = 2;
    g.permanentInviteCount = 2;
    g.permanentInvites = [
      { code: 'abc', channelName: 'welcome', inviterId: g.ownerId, inviterName: 'owner' },
      {
        code: 'top',
        channelName: 'welcome',
        inviterId: 'tg',
        inviterName: 'Top.gg',
        inviterIsBot: true,
      },
    ];
    const f = run(g).find((x) => x.rule === 'invite-hygiene');
    expect(f?.severity).toBe('info');
    expect(f?.title).toBe('2 official permanent invite(s)');
    expect(f?.detail).toContain('abc → #welcome (owner)');
  });
  it('still warns about permanent invites made by someone else', () => {
    const g = g0();
    g.inviteCount = 2;
    g.permanentInviteCount = 2;
    g.permanentInvites = [
      { code: 'abc', inviterId: g.ownerId },
      { code: 'leak', channelName: 'general', inviterId: '2', inviterName: 'member' },
    ];
    const f = run(g).find((x) => x.rule === 'invite-hygiene');
    expect(f?.severity).toBe('warning');
    expect(f?.title).toBe('1 invite(s) without expiry or use limit');
    expect(f?.detail).toContain('leak → #general (member)');
    expect(f?.detail).not.toContain('abc');
  });
  it('stops warning about permanent invites approved in the dashboard', () => {
    const g = g0();
    g.inviteCount = 2;
    g.permanentInviteCount = 2;
    g.permanentInvites = [
      { code: 'site', inviterId: '2', inviterName: 'member', approved: true },
      { code: 'leak', inviterId: '2', inviterName: 'member' },
    ];
    const one = run(g).find((x) => x.rule === 'invite-hygiene');
    expect(one?.title).toBe('1 invite(s) without expiry or use limit');
    expect(one?.detail).not.toContain('site');
    g.permanentInvites[1]!.approved = true;
    expect(run(g).find((x) => x.rule === 'invite-hygiene')?.severity).toBe('info');
  });
  it('owner-made webhooks in read-only channels are trusted info', () => {
    const g = g0();
    g.webhookCount = 2;
    g.webhooks = [
      {
        name: 'Announcer',
        channelName: 'announcements',
        creatorName: 'owner',
        creatorId: g.ownerId,
        everyoneCanSend: false,
      },
      {
        name: 'Verified',
        channelName: 'news',
        creatorId: 'vb',
        creatorIsBot: true,
        creatorVerifiedBot: true,
        creatorCanManageWebhooks: true,
        everyoneCanSend: false,
      },
    ];
    const f = run(g).find((x) => x.rule === 'webhooks');
    expect(f?.severity).toBe('info');
    expect(f?.title).toBe('2 trusted webhook(s)');
    expect(f?.detail).toContain('✓ Announcer → #announcements (created by owner)');
  });
  it('member-made webhook in a writable channel warns; recent ones are critical', () => {
    const g = g0();
    g.webhookCount = 2;
    g.webhooks = [
      {
        name: 'Announcer',
        channelName: 'announcements',
        creatorId: g.ownerId,
        everyoneCanSend: false,
      },
      {
        name: 'Spam',
        channelName: 'general',
        creatorName: 'member',
        creatorId: '2',
        creatorIsBot: false,
        everyoneCanSend: true,
        createdAt: 0,
      },
    ];
    let f = run(g).find((x) => x.rule === 'webhooks');
    expect(f?.severity).toBe('warning');
    expect(f?.title).toBe('1 unverified webhook(s)');
    expect(f?.detail).toContain('⚠ Spam → #general (member-made; @everyone can post here)');
    expect(f?.detail).toContain('✓ Announcer');
    g.webhooks[1].createdAt = Date.now() - 60_000;
    f = run(g).find((x) => x.rule === 'webhooks');
    expect(f?.severity).toBe('critical');
  });
  it('unverified bots need review even in read-only channels', () => {
    const g = g0();
    g.webhookCount = 1;
    g.webhooks = [
      {
        name: 'Bot',
        channelName: 'news',
        creatorId: 'ub',
        creatorIsBot: true,
        creatorVerifiedBot: false,
        creatorCanManageWebhooks: true,
        everyoneCanSend: false,
      },
    ];
    expect(run(g).find((x) => x.rule === 'webhooks')?.severity).toBe('warning');
  });
  it('owner webhook stays trusted in a writable channel; unknown creator needs review', () => {
    const g = g0();
    g.webhookCount = 2;
    g.webhooks = [
      { name: 'Open', channelName: 'general', creatorId: g.ownerId, everyoneCanSend: true },
      { name: 'Ghost', channelName: 'rules', everyoneCanSend: false },
    ];
    const f = run(g).find((x) => x.rule === 'webhooks');
    expect(f?.severity).toBe('warning');
    expect(f?.title).toBe('1 unverified webhook(s)');
  });
  it('does not list managed bot roles in the 2FA warning', () => {
    const f = run(g0()).find((x) => x.rule === 'moderator-2fa');
    expect(f?.severity).toBe('warning');
    expect(f?.detail).not.toContain('DISBOARD');
  });
});
