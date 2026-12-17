import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodePlaybookState, encodePlaybookState } from '../src/playbooks.js';
import { localizeAuditFindings } from '../src/audit-localization.js';

describe('playbook customIds round-trip like Discord delivers them', () => {
  for (const targetId of [null, '1582424101820305470']) {
    for (const mode of ['apply', 'confirm', 'cancel']) {
      it(mode + ' with target ' + String(targetId), () => {
        const entry = {
          guildId: '1583030263045431399',
          actorId: '917425465210322955',
          key: 'contain-raid' as const,
          targetId,
          createdAt: Date.now(),
        };
        const customId = 'playbook:' + mode + ':' + encodePlaybookState('1583030550891986974', entry);
        expect(customId.length).toBeLessThanOrEqual(100);
        const [, m, id, ...rest] = customId.split(':');
        expect(m).toBe(mode);
        const decoded = decodePlaybookState([id!, ...rest], entry.guildId);
        expect(decoded?.id).toBe('1583030550891986974');
        expect(decoded?.entry).toEqual(entry);
        expect(Date.now() - decoded!.entry.createdAt).toBeLessThan(10 * 60_000);
      });
    }
  }
});

describe('invite pause uses incident actions', () => {
  it('no longer toggles the INVITES_DISABLED feature to pause', () => {
    for (const f of ['raid-runtime.ts', 'playbooks.ts']) {
      const src = readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
      expect(src).not.toContain('disableInvites(true)');
    }
    const ip = readFileSync(new URL('../src/invite-pause.ts', import.meta.url), 'utf8');
    expect(ip).toContain('/incident-actions');
  });
});

describe('/fix only removes permissions Hexguard can restore', () => {
  it('filters by the bot permissions', () => {
    const src = readFileSync(new URL('../src/fix-executor.ts', import.meta.url), 'utf8');
    expect(src).toContain('const restorable = action.permissions.filter');
  });
});

describe('OK checks', () => {
  it('never show an empty body or a recommendation', () => {
    const [bots, filter] = localizeAuditFindings(
      [
        { rule: 'bot-bloat', severity: 'ok', title: 'x', detail: '' },
        { rule: 'explicit-filter', severity: 'ok', title: 'Filtro al máximo', detail: 'x', fixHint: 'y' },
      ],
      'en',
    );
    expect(bots!.detail).not.toBe('');
    expect(filter!.detail).not.toContain('Review');
    expect(filter!.fixHint).toBeUndefined();
  });
});
