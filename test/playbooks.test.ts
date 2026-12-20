import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildPlaybookPlan, getPlaybookTactic, isSameRoleSnapshot } from '../src/playbooks.js';

describe('reversible playbook definitions', () => {
  it('chains the supported reversible response types in order', () => {
    expect(buildPlaybookPlan('contain-nuke')).toEqual(['remove-roles', 'lockdown', 'pause-invites']);
    expect(buildPlaybookPlan('contain-raid')).toEqual(['lockdown', 'pause-invites']);
    expect(buildPlaybookPlan('suspicious-bot')).toEqual(['remove-roles']);
    expect(buildPlaybookPlan('contain-raid', false)).toEqual(['lockdown']);
    expect(buildPlaybookPlan('contain-nuke', false)).toEqual(['remove-roles', 'lockdown']);
  });
  it('assigns the tactic label to each named playbook', () => {
    expect(getPlaybookTactic('contain-nuke')).toBe('permission-escalation');
    expect(getPlaybookTactic('contain-raid')).toBe('join-flood');
    expect(getPlaybookTactic('suspicious-bot')).toBe('rogue-bot');
  });
  it('requires the exact role snapshot to match before restoring removed roles', () => {
    expect(isSameRoleSnapshot(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(isSameRoleSnapshot(['a', 'c'], ['a', 'b'])).toBe(false);
  });
});

describe('playbook apply and undo UX', () => {
  it('exposes a separate Apply then Confirm apply step and an Undo path', () => {
    const source = readFileSync(new URL('../src/playbooks.ts', import.meta.url), 'utf8');
    expect(source).toContain("setCustomId('playbook:apply:' + encodePlaybookState(i.id, pending.get(i.id)!))");
    expect(source).toContain("setCustomId('playbook:confirm:' + encodePlaybookState(id, entry))");
    expect(source).toContain("'playbook:undo:' + run.id");
  });
});

describe('/playbook undo command', () => {
  it('exposes an undo subcommand and resolves a stored run ID', () => {
    const commands = readFileSync(new URL('../src/commands/setup.ts', import.meta.url), 'utf8');
    const source = readFileSync(new URL('../src/playbooks.ts', import.meta.url), 'utf8');
    expect(commands).toContain(".setName('undo')");
    expect(commands).toContain(".setName('run_id')");
    expect(source).toContain("if (subcommand === 'undo')");
    expect(source).toContain("getRun(runId, guild.id)");
  });
});
