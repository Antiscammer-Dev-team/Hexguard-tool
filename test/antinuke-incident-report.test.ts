import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildNearLimitLogLine,
  describeContainment,
  formatActorLabel,
} from '../src/actor-label.js';
import { buildPostMortem } from '../src/postmortem.js';
import { buildIncidentReviewEmbed } from '../src/incident-review.js';

const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../src/incident-rollback-runner.ts', import.meta.url), 'utf8');

describe('actor label captured before containment', () => {
  it('keeps tag and ID, marks bots and strips markdown/mentions', () => {
    expect(
      formatActorLabel({ id: '1583234312759677010', tag: 'Hexguard Attack Sim#5767', bot: true }),
    ).toBe('**Hexguard Attack Sim#5767** [bot] (`1583234312759677010`)');
    expect(formatActorLabel({ id: '42', tag: '*evil*`<@1>' })).toBe('**evil1** (`42`)');
    expect(formatActorLabel({ id: '42' })).toBe('(`42`)');
    expect(formatActorLabel({ id: '7', tag: 'a\n[x](https://e.vil)\u202e#1' })).toBe(
      '**ax' + 'httpse.vil#1** (`7`)',
    );
  });
});

describe('Limit-1 warning line', () => {
  const base = {
    actorLabel: '**Sim#1** [bot] (`1`)',
    count: 4,
    threshold: 5,
    what: 'channel create',
  };
  it('never claims a DM was sent to a bot and never uses a mention', () => {
    const en = buildNearLimitLogLine({ ...base, es: false, delivery: 'bot' });
    expect(en).toContain("bots can't be DMed");
    expect(en).not.toContain('warned by DM');
    expect(en).toContain('**Sim#1**');
    expect(en).toContain('4/5');
    expect(en).not.toContain('<@');
    const es = buildNearLimitLogLine({ ...base, es: true, delivery: 'bot' });
    expect(es).toContain('a los bots no se les puede enviar DM');
    expect(es).not.toContain('avisado por DM');
  });
  it('reports real DM delivery for humans', () => {
    expect(buildNearLimitLogLine({ ...base, es: false, delivery: 'sent' })).toContain(
      'They were warned by DM.',
    );
    expect(buildNearLimitLogLine({ ...base, es: false, delivery: 'failed' })).toContain(
      'could not be delivered',
    );
    expect(buildNearLimitLogLine({ ...base, es: false, delivery: 'none' })).toContain(
      'Not in the server',
    );
  });
});

describe('containment summary', () => {
  it('explains that a kicked bot loses its integration', () => {
    expect(
      describeContainment({ es: false, action: 'kick', status: 'applied', bot: true }),
    ).toContain('integration');
    expect(
      describeContainment({ es: true, action: 'kick', status: 'applied', bot: true }),
    ).toContain('integración');
    expect(
      describeContainment({ es: false, action: 'quarantine', status: 'applied', bot: false }),
    ).toContain('quarantined');
    expect(
      describeContainment({ es: false, action: 'kick', status: 'blocked', bot: true }),
    ).toContain('not applied');
  });
});

describe('real containment incident report', () => {
  const actorLabel = formatActorLabel({
    id: '1583234312759677010',
    tag: 'Hexguard Attack Sim#5767',
    bot: true,
  });
  it('post-mortem names the actor by tag + ID with a full timeline', () => {
    const t0 = Date.UTC(2026, 11, 20, 16, 56, 0);
    const pm = buildPostMortem({
      locale: 'en',
      actorLabel,
      trigger: '5 × channel-create (limit 5)',
      detectedAt: t0 + 2100,
      containedAt: t0 + 2400,
      containSummary: describeContainment({
        es: false,
        action: 'kick',
        status: 'applied',
        bot: true,
      }),
      rollbackStartedAt: t0 + 2600,
      completedAt: t0 + 4000,
      auditEntries: [0, 300, 500, 900, 1300].map((ms) => ({
        action: 10,
        createdTimestamp: t0 + ms,
      })),
      cleanup: { channelsDeleted: 5 },
      restoration: null,
      failures: [],
    });
    expect(pm.summary).toContain('Hexguard Attack Sim#5767');
    expect(pm.summary).toContain('5 × channel created');
    expect(pm.summary).toContain('Containment: bot kicked');
    expect(pm.summary).toContain('Cleaned: 5 channels');
    expect(pm.summary).not.toContain('<@');
    expect(pm.text).toContain('16:56:00');
    expect(pm.text).toContain('1583234312759677010');
  });
  it('review embed uses the captured label', () => {
    const review = {
      mode: 'cleanup_and_restore' as const,
      deleted: [],
      created: ['5 channels'],
      changed: [],
      restored: ['Removed 5 channels the attacker created'],
      pending: [],
      cannotRestore: [],
      failures: [],
    };
    const embed = buildIncidentReviewEmbed(
      review,
      '1583234312759677010',
      undefined,
      actorLabel,
    ).toJSON();
    expect(embed.description).toContain('Hexguard Attack Sim#5767');
    expect(embed.description).not.toContain('<@');
  });
  it('wires the label into the handler and never loses the report on a rollback crash', () => {
    const handler = index.slice(index.indexOf('const detection = antiNukeWindow.recordEvent('));
    expect(index).toContain('const actorLabel = formatActorLabel({');
    expect(handler).toContain('postIncidentFallbackReport(guild, settings, {');
    expect(handler).toContain('actorLabel,');
    expect(index).not.toContain("'. They were warned by DM.'");
    expect(runner).toContain("actorLabel: options.actorLabel ?? '<@' + executorId + '>'");
    expect(runner).toContain("'Rollback step failed: '");
    // Crash and timeout fallbacks are mutually exclusive (no duplicate report).
    expect(handler).toContain('fallbackPosted = true;');
    expect(handler).toContain('!fallbackPosted &&');
    // No case / rollback off still post a report on a real containment.
    expect(handler).toContain('Case storage was unavailable, so automatic rollback was skipped.');
    expect(handler).toContain('Automatic rollback is off for this server; nothing was cleaned up.');
  });
});
