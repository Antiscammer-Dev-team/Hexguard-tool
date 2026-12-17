import { describe, expect, it } from 'vitest';
import {
  BOT_SCREENING_TACTIC,
  formatSecurityTactic,
  getAntiNukeTactic,
  getRaidTactic,
} from '../src/tactics.js';

describe('security tactic classification', () => {
  it.each([
    ['channel-delete', 'mass-delete'],
    ['role-delete', 'mass-delete'],
    ['channel-create', 'mass-create'],
    ['role-create', 'mass-create'],
    ['ban-kick', 'mass-ban-kick'],
    ['administrator-grant', 'permission-escalation'],
    ['dangerous-permission-grant', 'permission-escalation'],
    ['webhook-create', 'webhook-abuse'],
    ['bot-add', 'rogue-bot'],
    ['unrecognized-event', 'other'],
  ] as const)('maps Anti-nuke event %s to %s', (eventKind, tactic) => {
    expect(getAntiNukeTactic(eventKind)).toBe(tactic);
  });

  it('maps join bursts and new-account signals to distinct tactics', () => {
    expect(getRaidTactic('raid.join_burst')).toBe('join-flood');
    expect(getRaidTactic('raid.new_account')).toBe('new-account-risk');
  });

  it('labels Bot Screening cases as rogue-bot', () => {
    expect(BOT_SCREENING_TACTIC).toBe('rogue-bot');
  });

  it('formats tactic names in English and Spanish while retaining the stable key', () => {
    expect(formatSecurityTactic('permission-escalation', 'en')).toBe(
      'Permission escalation (permission-escalation)',
    );
    expect(formatSecurityTactic('permission-escalation', 'es')).toBe(
      'Escalada de permisos (permission-escalation)',
    );
  });
});
