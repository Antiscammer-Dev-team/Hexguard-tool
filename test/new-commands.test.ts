import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { getPartnerBot, isPartnerBot } from '../src/partner-bots.js';
import { historyCommand } from '../src/commands/user-app.js';
import { optionalPermissionMessage } from '../src/commands/helpers.js';
import {
  accountAgeDays,
  botCheckPartnerLine,
  classifyInvite,
  dangerousInviteBits,
  fitLines,
  grants,
  historyLines,
  memberCacheNotice,
  isStaffBits,
  parseBotInvite,
  structureOnly,
} from '../src/new-commands.js';

describe('optional permission guidance', () => {
  it('explains Manage Server and Manage Webhooks in English and Spanish', () => {
    expect(optionalPermissionMessage('Manage Server', false)).toContain('optional');
    expect(optionalPermissionMessage('Manage Server', true)).toContain('opcional');
    expect(optionalPermissionMessage('Manage Webhooks', false)).toContain('Manage Webhooks');
    expect(optionalPermissionMessage('Manage Webhooks', true)).toContain('Gestionar webhooks');
  });
});

describe('/whocan', () => {
  it('counts Administrator as holding every permission', () => {
    expect(grants(PermissionFlagsBits.Administrator, 'BanMembers')).toBe(true);
    expect(grants(PermissionFlagsBits.BanMembers, 'BanMembers')).toBe(true);
    expect(grants(PermissionFlagsBits.KickMembers, 'BanMembers')).toBe(false);
  });
  it('reports incomplete member counts in English and Spanish', () => {
    expect(memberCacheNotice(120, 85, false)).toBe(
      'Incomplete count: some members are not cached.',
    );
    expect(memberCacheNotice(120, 85, true)).toBe('Recuento incompleto: faltan miembros en caché.');
    expect(memberCacheNotice(85, 85, false)).toBeNull();
  });
  it('never cuts a line and says how many are left', () => {
    const lines = Array.from(
      { length: 200 },
      (_, n) => '<@' + (100000000000000000n + BigInt(n)) + '>',
    );
    const value = fitLines(lines, false);
    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value).toMatch(/\+\d+ more$/);
  });
});

describe('official partner bots', () => {
  it('recognizes AntiScammer by its exact bot user ID', () => {
    expect(isPartnerBot('1345943818633085040')).toBe(true);
    expect(getPartnerBot('1345943818633085040')).toEqual({
      id: '1345943818633085040',
      name: 'AntiScammer',
      since: '2026-12-20',
    });
    expect(isPartnerBot('123456789012345678')).toBe(false);
    expect(getPartnerBot('123456789012345678')).toBeNull();
  });
});

describe('/botcheck', () => {
  it('parses client_id and permissions from an invite link', () => {
    const parsed = parseBotInvite(
      'https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=8&scope=bot',
    );
    expect(parsed).toEqual({ clientId: '1582424101820305470', permissions: 8n });
    expect(dangerousInviteBits(8n, false)).toContain('Administrator');
    expect(parseBotInvite('https://evil.example/oauth2/authorize?client_id=1')).toBeNull();
  });
  it('shows the official partner line and keeps dangerous invite warnings', () => {
    expect(botCheckPartnerLine('1345943818633085040', false)).toContain(
      'Hexguard partner: trusted by the Hexguard team since 2026-12-20',
    );
    expect(botCheckPartnerLine('1345943818633085040', true)).toContain(
      'Partner de Hexguard: de confianza para el equipo de Hexguard desde 2026-12-20',
    );
    expect(botCheckPartnerLine('123456789012345678', false)).toBeNull();
    expect(dangerousInviteBits(8n, false)).toContain('Administrator');
  });
  it('computes account age from the snowflake', () => {
    expect(
      accountAgeDays('1582424101820305470', Date.parse('2026-12-18T00:00:00Z')),
    ).toBeGreaterThanOrEqual(0);
  });
});

describe('/invites audit', () => {
  it('offers revoke for invites from people who left or non-staff', () => {
    expect(
      classifyInvite({
        permanent: true,
        unlimited: true,
        creatorPresent: false,
        creatorIsStaff: false,
      }),
    ).toBe('revoke');
    expect(
      classifyInvite({
        permanent: false,
        unlimited: true,
        creatorPresent: true,
        creatorIsStaff: false,
      }),
    ).toBe('revoke');
  });
  it('never auto-offers permanent staff invites: the owner decides', () => {
    expect(
      classifyInvite({
        permanent: true,
        unlimited: true,
        creatorPresent: true,
        creatorIsStaff: true,
      }),
    ).toBe('staff-permanent');
  });
  it('lists unlimited staff invites the same way /audit counts them', () => {
    expect(
      classifyInvite({
        permanent: false,
        unlimited: true,
        creatorPresent: true,
        creatorIsStaff: true,
      }),
    ).toBe('staff-permanent');
  });
  it('never offers approved invites, whoever made them', () => {
    expect(
      classifyInvite({
        permanent: true,
        unlimited: true,
        creatorPresent: false,
        creatorIsStaff: false,
        approved: true,
      }),
    ).toBe('ok');
  });
  it('leaves temporary limited invites alone', () => {
    expect(
      classifyInvite({
        permanent: false,
        unlimited: false,
        creatorPresent: false,
        creatorIsStaff: false,
      }),
    ).toBe('ok');
  });
  it('treats moderators as staff', () => {
    expect(isStaffBits(PermissionFlagsBits.ModerateMembers)).toBe(true);
    expect(isStaffBits(PermissionFlagsBits.SendMessages)).toBe(false);
  });
});

describe('/snapshot export', () => {
  it('drops member overwrites and keeps role overwrites', () => {
    const out = structureOnly({
      channels: [
        {
          id: 'c',
          overwrites: [
            { id: 'r', type: 0 },
            { id: 'u', type: 1 },
          ],
        },
      ],
    });
    expect(out.channels[0].overwrites).toEqual([{ id: 'r', type: 0 }]);
  });
});

describe('/history', () => {
  it('merges sources newest first', () => {
    const lines = historyLines(
      {
        cases: [
          {
            created_at: '2026-12-01T00:00:00Z',
            case_number: 3,
            event_kind: 'channel_delete',
            executor_id: 'u',
            action: 'kick',
            action_status: 'applied',
          },
        ],
        raid: [{ created_at: '2026-12-10T00:00:00Z', event_type: 'join_burst' }],
        screening: [],
        banEvasion: [{ created_at: '2026-12-05T00:00:00Z', kind: 'ban' }],
      },
      'u',
      false,
    );
    expect(lines.map((l) => l.at)).toEqual([
      '2026-12-10T00:00:00Z',
      '2026-12-05T00:00:00Z',
      '2026-12-01T00:00:00Z',
    ]);
    expect(lines[2].text).toContain('(did it)');
    expect(lines[2].text).toContain('channels deleted');
    expect(lines[0].text).not.toContain('join_burst');
  });
  it('merges duplicate same-day entries with a count', () => {
    const lines = historyLines(
      {
        cases: [],
        raid: [
          { created_at: '2026-12-17T10:00:03Z', event_type: 'lockdown.applied' },
          { created_at: '2026-12-17T10:00:02Z', event_type: 'lockdown.applied' },
          { created_at: '2026-12-17T10:00:01Z', event_type: 'lockdown.applied' },
        ],
        screening: [],
        banEvasion: [],
      },
      'u',
      true,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain('Canales bloqueados ×3');
  });
});

describe('/history command description', () => {
  it('describes member events in English and Spanish', () => {
    const command = historyCommand.toJSON();
    expect(command.description).toBe("A member's Hexguard events");
    expect(command.description_localizations?.['es-ES']).toBe('Eventos de Hexguard de un miembro');
  });
});
