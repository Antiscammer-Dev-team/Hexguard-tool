import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const sourceFiles = [
  '../src/dashboard-api.ts',
  '../src/index.ts',
  '../src/raid-runtime.ts',
  '../src/raid-automod.ts',
  '../src/join-gate.ts',
  '../src/automod-phishing.ts',
  '../src/honeypot.ts',
];

describe('dashboard change history constraint', () => {
  it('allows every action recorded by the application', () => {
    const sql = readFileSync(
      new URL('../supabase/dashboard-change-history-actions.sql', import.meta.url),
      'utf8',
    );
    const source = sourceFiles
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
      .join('\n');
    const calls = [...source.matchAll(/recordDashboardChange\(([\s\S]*?)\)/g)].map((m) => m[1]);
    const actions = new Set<string>();
    for (const call of calls) {
      const match = call.match(/'([a-z_]+\.[a-z_.]+)'/);
      if (match) actions.add(match[1]);
    }
    expect(actions.size).toBeGreaterThan(0);
    for (const action of actions) expect(sql).toContain("'" + action + "'");
    for (const action of [
      'fix.applied',
      'fix.undone',
      'raid.enabled',
      'raid.disabled',
      'raid.lockdown.enabled',
      'raid.lockdown.disabled',
      'raid.message_protection.updated',
      'raid.automod.applied',
      'raid.automod.removed',
      'joingate.enabled',
      'joingate.disabled',
      'ghost_pings.enabled',
      'ghost_pings.disabled',
      'automod_phishing.applied',
      'automod_phishing.removed',
      'invite.approved',
      'invite.unapproved',
    ]) {
      expect(sql).toContain("'" + action + "'");
    }
  });
});

// The history panel and Getting started share the same derived setup channel.
describe('dashboard /setup log channel source', () => {
  it('uses the same Anti-nuke or Raid channel saved by /setup in Getting started and Logs', () => {
    const api = readFileSync(new URL('../src/dashboard-api.ts', import.meta.url), 'utf8');
    const dashboard = readFileSync(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
    expect(api).toContain('presetConfiguration?.snapshot.antiNuke.logChannelId');
    expect(api).toContain('presetConfiguration?.snapshot.raid.logChannelId');
    expect(dashboard).toContain('function configuredLogChannelId()');
    expect(dashboard).toContain('id="security-log-channel"');
  });
});
