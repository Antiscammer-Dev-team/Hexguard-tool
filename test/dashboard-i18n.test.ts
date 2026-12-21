import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
const en = JSON.parse(
  readFileSync(new URL('../docs/i18n/dashboard.en.json', import.meta.url), 'utf8'),
) as Record<string, string>;
const es = JSON.parse(
  readFileSync(new URL('../docs/i18n/dashboard.es.json', import.meta.url), 'utf8'),
) as Record<string, string>;

describe('dashboard i18n', () => {
  it('has the same keys in every locale, with no empty values', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const dict of [en, es]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim(), key).not.toBe('');
      }
    }
  });

  it('every key used in the dashboard exists in every locale', () => {
    const used = [...html.matchAll(/data-i18n(?:-placeholder|-alt)?="([^"]+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(50);
    const missing = used.filter((key) => !(key in en) || !(key in es));
    expect(missing).toEqual([]);
  });

  it('has no inline data-en/data-es strings inside the dashboard app', () => {
    const start = html.indexOf('<section id="login"');
    const end = html.indexOf('<footer class="home-footer">');
    const app = html.slice(start, end);
    expect(app).not.toMatch(/data-(?:alt-|placeholder-)?en="/);
  });

  it('loads site scripts and icons from Pages, not the Render origin', () => {
    expect(html).not.toMatch(/<script src="(?:telemetry|micro)\.js/);
    expect(html).not.toMatch(/rel="icon" href="favicon/);
  });
});

describe('dashboard i18n embed', () => {
  it('embedded locale data matches the JSON files (run scripts/sync-dashboard-i18n.mjs)', () => {
    for (const [code, dict] of [
      ['en', en],
      ['es', es],
    ] as const) {
      const m = new RegExp(
        `<script type="application/json" id="i18n-${code}">([\\s\\S]*?)</script>`,
      ).exec(html);
      expect(m, code).not.toBeNull();
      expect(JSON.parse(m![1]!)).toEqual(dict);
    }
  });
});
