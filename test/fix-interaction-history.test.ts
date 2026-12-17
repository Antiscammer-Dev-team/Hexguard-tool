import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Regression coverage for the original ephemeral response and its reversible follow-up.
describe('/fix interaction response and dashboard history', () => {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  const start = source.indexOf('async function handleFixButton');
  const end = source.indexOf('async function dmEligibleGuilds', start);
  const handler = source.slice(start, end);

  it('edits the original ephemeral response after a deferred component interaction', () => {
    expect(handler).toContain('await i.deferUpdate();');
    expect(handler).toContain('await i.editReply({');
    expect(handler).not.toContain('i.message.edit(');
    expect(handler).toContain(".setCustomId('fix:undo:' + undoToken + ':' + encodeAppliedFix(applied, i.user.id))");
  });

  it('requires Manage Server and the initiating user for apply and undo', () => {
    expect(handler).toContain('PermissionFlagsBits.ManageGuild');
    expect(handler).toContain('pending.userId !== i.user.id');
    expect(handler).toContain("if (mode === 'undo')");
  });

  it('records both application and undo in dashboard_change_history', () => {
    expect(handler).toContain("'fix.applied'");
    expect(handler).toContain("'fix.undone'");
    expect(handler).toContain('recordDashboardChange(');
  });
});
