import { describe, expect, it } from 'vitest';
import { buildPlaybookPlan, getPlaybookTactic, isSameRoleSnapshot } from '../src/playbooks.js';

describe('reversible playbook definitions', () => {
  it('chains the supported reversible response types in order', () => {
    expect(buildPlaybookPlan('contain-nuke')).toEqual(['remove-roles', 'lockdown', 'pause-invites']);
    expect(buildPlaybookPlan('contain-raid')).toEqual(['lockdown', 'pause-invites']);
    expect(buildPlaybookPlan('suspicious-bot')).toEqual(['remove-roles']);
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
