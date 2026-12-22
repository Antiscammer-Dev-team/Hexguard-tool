import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import {
  DASHBOARD_SECURITY_HEADERS,
  dashboardPageCsp,
  safeTokenEqual,
  startDashboardServer,
  updateAntiNukeCase,
  validDashboardMutation,
  validGuildDataDeletionMutation,
} from '../src/dashboard-api.js';

let assetServer: Server;
beforeAll(async () => {
  assetServer = startDashboardServer(
    { isReady: () => true, guilds: { cache: new Map() } } as never,
    0,
  );
  await new Promise<void>((resolve) =>
    assetServer.listening ? resolve() : assetServer.once('listening', resolve),
  );
});
afterAll(() => {
  assetServer.close();
});

describe('dashboard security hardening', () => {
  it('compares CSRF tokens safely', () => {
    expect(safeTokenEqual('abc', 'abc')).toBe(true);
    expect(safeTokenEqual('abd', 'abc')).toBe(false);
    expect(safeTokenEqual('ab', 'abc')).toBe(false);
    expect(safeTokenEqual(undefined, 'abc')).toBe(false);
    expect(safeTokenEqual(['abc'], 'abc')).toBe(false);
    expect(safeTokenEqual('', '')).toBe(false);
  });
  it('keeps mutation checks working', () => {
    expect(validDashboardMutation('https://h.test', 'h.test', 't', 't')).toBe(true);
    expect(validDashboardMutation(undefined, 'h.test', 't', 't')).toBe(true);
    expect(validDashboardMutation('https://evil.test', 'h.test', 't', 't')).toBe(false);
    expect(validDashboardMutation('https://h.test', 'h.test', 'x', 't')).toBe(false);
    expect(validGuildDataDeletionMutation(undefined, 'h.test', 't', 't')).toBe(false);
    expect(validGuildDataDeletionMutation('https://h.test', 'h.test', 't', 't')).toBe(true);
  });
  it('forbids framing the dashboard', () => {
    expect(DASHBOARD_SECURITY_HEADERS['X-Frame-Options']).toBe('DENY');
    expect(DASHBOARD_SECURITY_HEADERS['Content-Security-Policy']).toContain(
      "frame-ancestors 'none'",
    );
  });
  it('compares the privacy export CSRF token in constant time', () => {
    const source = readFileSync(new URL('../src/dashboard-api.ts', import.meta.url), 'utf8');
    expect(source).toContain("safeTokenEqual(req.headers['x-csrf-token'], current.value.csrf)");
    expect(source).not.toContain("req.headers['x-csrf-token'] !== current.value.csrf");
  });
  it('scopes Anti-nuke case updates to the guild', async () => {
    const urls: string[] = [];
    const previousFetch = globalThis.fetch;
    process.env.SUPABASE_URL = 'https://db.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'x';
    globalThis.fetch = (async (input: unknown) => {
      urls.push(String(input));
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    try {
      await updateAntiNukeCase('case-1', { reminded_at: 'now' }, 'guild-1');
      expect(urls[0]).toContain('antinuke_cases?id=eq.case-1&guild_id=eq.guild-1');
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
  it('does not allow marketing-site scripts on the signed-in dashboard', () => {
    const html = readFileSync(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
    const csp = dashboardPageCsp(html);
    const scriptSrc = csp.split('; ').find((part) => part.startsWith('script-src'))!;
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain('https://hexguard.pages.dev');
    expect(html).not.toMatch(
      /src="https:\/\/hexguard\.pages\.dev\/(?:home|motion|micro|telemetry)\.js/,
    );
    expect(html).toContain('src="/home.js');
    expect(html).toContain('src="/telemetry.js');
  });
  it('serves dashboard scripts from the signed-in origin', async () => {
    const port = (assetServer.address() as AddressInfo).port;
    const page = await fetch('http://127.0.0.1:' + port + '/dashboard');
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toBe(dashboardPageCsp(html));
    expect(html).toContain('src="/home.js');
    const script = await fetch('http://127.0.0.1:' + port + '/home.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('javascript');
    expect(await script.text()).toContain('use strict');
  });
});
