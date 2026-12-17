import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodePlaybookState, encodePlaybookState } from '../src/playbooks.js';
import { decodeAppliedFix, encodeAppliedFix } from '../src/fix-executor.js';
import { localizeAuditFindings } from '../src/audit-localization.js';

describe('playbook state in customId', () => {
  it('round-trips and fits in 100 chars', () => {
    const entry = {
      guildId: 'g',
      actorId: '917425465210322955',
      key: 'contain-nuke' as const,
      targetId: '1582424101820305470',
      createdAt: Date.now(),
    };
    const encoded = encodePlaybookState('1583030550891986974', entry);
    expect(('playbook:confirm:' + encoded).length).toBeLessThanOrEqual(100);
    const decoded = decodePlaybookState(encoded.split(':'), 'g');
    expect(decoded?.entry).toEqual(entry);
  });
  it('rejects tampered state', () => {
    expect(decodePlaybookState(['1', '9', '-', '917425465210322955', 'abc'], 'g')).toBeNull();
  });
});

describe('fix undo state in customId', () => {
  it('round-trips a role fix within 100 chars', () => {
    const applied = {
      kind: 'role-permissions' as const,
      roleId: '1583030263045431399',
      before: '2251799813685247',
      after: '2251799276814335',
      title: 't',
    };
    const enc = encodeAppliedFix(applied, '917425465210322955');
    const token = BigInt('1583030550891986974').toString(36) + '12';
    expect(('fix:undo:' + token + ':' + enc).length).toBeLessThanOrEqual(100);
    const dec = decodeAppliedFix(enc.split(':'));
    expect(dec?.applied).toMatchObject({ roleId: applied.roleId, before: applied.before, after: applied.after });
  });
  it('does not fetch all members unconditionally', () => {
    const src = readFileSync(new URL('../src/fix-executor.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('await guild.members.fetch();');
  });
});

describe('raid lockdown keeps its log channel writable', () => {
  it('skips the log channel and never fails on log send', () => {
    const src = readFileSync(new URL('../src/raid-runtime.ts', import.meta.url), 'utf8');
    expect(src).toContain('keepOpen.has(channel.id)');
    expect(src).toContain('Raid log send failed');
  });
});

describe('OK audit checks', () => {
  it('have no recommendation and a clean title', () => {
    const [f] = localizeAuditFindings(
      [{ rule: 'staff-overwrites', severity: 'ok', title: 'x', detail: 'y', fixHint: 'z' }],
      'en',
    );
    expect(f.title).toBe('Internal channels protected');
    expect(f.fixHint).toBeUndefined();
  });
});
