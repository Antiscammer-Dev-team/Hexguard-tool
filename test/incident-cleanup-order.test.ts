import { describe, expect, it } from 'vitest';
import { cleanupIncidentResources } from '../src/incident-rollback.js';

function guildWithout() {
  const calls: string[] = [];
  return {
    calls,
    guild: {
      members: { me: { permissions: { has: () => false } } },
      invites: {
        fetch: async () => {
          calls.push('invites');
          return new Map();
        },
      },
      emojis: {
        fetch: async () => {
          calls.push('emoji');
          return null;
        },
      },
      stickers: {
        fetch: async () => {
          calls.push('sticker');
          return null;
        },
      },
      channels: {
        fetch: async () => {
          calls.push('channels');
        },
        cache: new Map(),
      },
    },
  };
}

describe('audit 3: rollback cleanup', () => {
  it('skips invite/emoji/sticker cleanup without failures when the permission was never granted', async () => {
    const { guild, calls } = guildWithout();
    const plan = {
      actorId: '1',
      startAt: 0,
      endAt: Date.now(),
      cleanup: [
        { resource: 'invite', id: 'abc' },
        { resource: 'emoji', id: '2' },
        { resource: 'sticker', id: '3' },
      ],
    };
    const report = await cleanupIncidentResources(guild as never, plan as never, {
      delayMs: 0,
      messages: false,
    });
    expect(report.failures).toEqual([]);
    expect(report.skipped).toHaveLength(3);
    expect(calls).toEqual([]);
  });
});
