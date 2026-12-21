import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const html = await readFile(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const antinuke = (log) => ({
  settings: {
    enabled: false,
    logChannelId: log,
    channelDeleteThreshold: 3,
    channelCreateThreshold: 5,
    roleDeleteThreshold: 3,
    roleCreateThreshold: 5,
    banKickThreshold: 5,
    windowSeconds: 60,
    cooldownSeconds: 60,
    trustedUserIds: [],
    trustedRoleIds: [],
    actionsEnabled: false,
    dryRun: true,
    responseAction: 'none',
    quarantineRoleId: null,
    timeoutMinutes: 60,
    rollbackMode: 'cleanup',
  },
  ownerId: 'o',
  channels: [{ id: log, name: log }],
  roles: [],
  botRolePosition: 10,
  cases: [],
});
async function boot(hook) {
  const calls = [];
  const dom = new JSDOM(html, {
    url: 'https://hexguard.example/dashboard',
    runScripts: 'outside-only',
    beforeParse(window) {
      window.fetch = async (input, options = {}) => {
        const url = String(input);
        calls.push({ url, options });
        const custom = await hook?.(url, options);
        if (custom) return custom;
        const [, id, path] = url.match(/guilds\/(\d+)(.*)/) ?? [];
        const log = id === '1' ? 'logA' : 'logB';
        const body =
          url === '/api/me'
            ? { user: { username: 'T' }, csrfToken: 'c' }
            : url === '/api/guilds'
              ? {
                  guilds: [
                    { id: '1', name: 'A' },
                    { id: '2', name: 'B' },
                  ],
                }
              : ({
                  '': { latestAudit: null },
                  '/history': { history: [] },
                  '/settings': { settings: { log_channel_id: log, modules: {} } },
                  '/channels': { channels: [{ id: log, name: log }] },
                  '/changes': { history: [] },
                  '/antinuke': antinuke(log),
                  '/fix/actions': { actions: [{ id: 'role-9', title: 't' }] },
                  '/fix/preview': { token: 'p', action: { title: 't', description: 'd' } },
                  '/fix/confirm': { undoToken: 'UNDO' },
                }[path] ?? {});
        return { ok: true, json: async () => body };
      };
    },
  });
  dom.window.eval(script);
  const $ = (id) => dom.window.document.getElementById(id);
  const open = (name) =>
    [...dom.window.document.querySelectorAll('#guilds button')]
      .find((b) => b.textContent === name)
      .click();
  return { calls, $, open };
}
const ready = ($) => vi.waitFor(() => expect($('antinuke-save').disabled).toBe(false));

describe('dashboard page', () => {
  it('sends the rollback mode', async () => {
    const { calls, $ } = await boot();
    await ready($);
    expect($('antinuke-rollback-mode').value).toBe('cleanup');
    $('antinuke-rollback-mode').value = 'off';
    $('antinuke-save').click();
    await vi.waitFor(() => expect(calls.some((c) => c.options.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.options.method === 'PATCH');
    expect(JSON.parse(patch.options.body).rollbackMode).toBe('off');
  });

  it('cannot save the previous server after the next one fails to load', async () => {
    const { $, open, calls } = await boot((url) =>
      url === '/api/guilds/2/changes'
        ? { ok: false, status: 500, json: async () => ({ error: 'boom' }) }
        : null,
    );
    await ready($);
    open('B');
    await vi.waitFor(() => expect($('overview').textContent).toContain('could not be loaded'));
    expect($('antinuke-save').disabled).toBe(true);
    expect($('antinuke-trusted')).toBeNull();
    $('antinuke-save').click();
    expect(calls.some((c) => c.options.method === 'PATCH')).toBe(false);
  });

  it('ignores a slow answer from the server that was left', async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const { $, open } = await boot(async (url) => {
      if (url === '/api/guilds/1/history') await gate;
      return null;
    });
    await vi.waitFor(() => expect($('guilds').textContent).toContain('B'));
    open('B');
    await ready($);
    expect($('antinuke-log-channel').value).toBe('logB');
    release();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect($('antinuke-log-channel').value).toBe('logB');
  });

  it('keeps Undo available after applying a fix', async () => {
    const { $, calls } = await boot();
    await ready($);
    $('fix-open').click();
    await vi.waitFor(() => expect($('fix-workflow').classList.contains('hidden')).toBe(false));
    $('fix-preview').click();
    await vi.waitFor(() => expect($('fix-preview-card').classList.contains('hidden')).toBe(false));
    $('fix-confirm').click();
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.url.endsWith('/fix/actions'))).toHaveLength(2),
    );
    await vi.waitFor(() => expect($('fix-undo').classList.contains('hidden')).toBe(false));
    $('fix-undo').click();
    await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith('/fix/undo'))).toBe(true));
  });

  it('approves a permanent invite from the security overview', async () => {
    let status = 'unapproved';
    const { $, calls } = await boot((url, options) => {
      if (!url.endsWith('/1/invites')) return null;
      if (options.method === 'POST') status = 'approved';
      return {
        ok: true,
        json: async () => ({
          canApprove: true,
          invites: [{ code: '<b>x', channelName: 'web', inviterName: 'mod', uses: 4, status }],
        }),
      };
    });
    const button = () => $('overview').querySelector('.permanent-invites button');
    await vi.waitFor(() => expect(button()?.textContent).toBe('Approve'));
    expect($('overview').textContent).toContain('discord.gg/<b>x');
    button().click();
    await vi.waitFor(() => expect(button().textContent).toBe('Remove approval'));
    const sent = calls.find((c) => c.url.endsWith('/invites') && c.options.method === 'POST');
    expect(JSON.parse(sent.options.body)).toEqual({ code: '<b>x', approved: true });
    expect(sent.options.headers['X-CSRF-Token']).toBe('c');
  });

  it('shows why invites are unavailable without breaking the overview', async () => {
    const { $ } = await boot((url) =>
      url.endsWith('/invites')
        ? { ok: false, status: 503, json: async () => ({ error: 'Apply the SQL' }) }
        : null,
    );
    await ready($);
    await vi.waitFor(() =>
      expect($('overview').querySelector('.permanent-invites').textContent).toContain('Apply the SQL'),
    );
  });
});
