import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUDIT_MODULES, filterFindings, runAudit } from '../src/audit.js';
import { getGuildModules } from '../src/dashboard-api.js';
import { messyGuild } from './fixtures.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('dashboard audit modules', () => {
  it('skips disabled checks, excludes their penalties, and reports the disabled module', () => {
    const guild = messyGuild();
    const enabled = runAudit(guild);
    const disabled = runAudit(guild, undefined, { ...DEFAULT_AUDIT_MODULES, roles: false });

    expect(enabled.findings.some((finding) => finding.category === 'roles')).toBe(true);
    expect(disabled.findings.some((finding) => finding.category === 'roles')).toBe(false);
    expect(disabled.score).toBeGreaterThan(enabled.score);
    expect(disabled.findings).toContainEqual(
      expect.objectContaining({
        severity: 'info',
        title: 'Módulo desactivado en el panel: Roles / Module disabled in the dashboard: Roles',
      }),
    );
    expect(filterFindings(disabled.findings, 'roles')).toContainEqual(
      expect.objectContaining({ rule: 'module-disabled-roles' }),
    );
  });

  it('keeps one distinct notice for every disabled module after title deduplication', () => {
    const disabled = runAudit(messyGuild(), undefined, {
      ...DEFAULT_AUDIT_MODULES,
      roles: false,
      webhooks: false,
    });
    const notices = disabled.findings.filter((finding) =>
      finding.rule.startsWith('module-disabled-'),
    );

    expect(notices).toHaveLength(2);
    expect(notices.map((finding) => finding.rule)).toEqual([
      'module-disabled-roles',
      'module-disabled-webhooks',
    ]);
    expect(filterFindings(disabled.findings, 'webhooks')).toContainEqual(
      expect.objectContaining({ rule: 'module-disabled-webhooks' }),
    );
    expect(notices.every((finding) => finding.detail.includes(' / '))).toBe(true);
  });

  it('keeps the current behavior when module settings are omitted', () => {
    const guild = messyGuild();
    expect(runAudit(guild)).toEqual(runAudit(guild, undefined, DEFAULT_AUDIT_MODULES));
  });

  it('enables every module when Supabase is not configured', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');

    await expect(getGuildModules('guild-1')).resolves.toEqual(DEFAULT_AUDIT_MODULES);
  });

  it('enables every module when no settings row exists', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );

    await expect(getGuildModules('guild-1')).resolves.toEqual(DEFAULT_AUDIT_MODULES);
  });

  it('enables every module when the Supabase settings query fails', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('temporary failure', { status: 500 })),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(getGuildModules('guild-1')).resolves.toEqual(DEFAULT_AUDIT_MODULES);
    expect(warn).toHaveBeenCalled();
  });

  it('uses the saved module flags and defaults missing flags to enabled', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify([{ modules: { roles: false, webhooks: false } }]), {
            status: 200,
          }),
      ),
    );

    await expect(getGuildModules('guild-1')).resolves.toEqual({
      roles: false,
      channels: true,
      settings: true,
      bots: true,
      webhooks: false,
    });
  });
});
