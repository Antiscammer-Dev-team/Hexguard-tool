import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const docs = new URL('../docs/', import.meta.url);
const headers = readFileSync(new URL('_headers', docs), 'utf8');
const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? '';
const directive = (name: string) =>
  csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + ' ')) ?? '';
const hash = (text: string) =>
  "'sha256-" + createHash('sha256').update(text, 'utf8').digest('base64') + "'";

const inline = { script: [] as string[], style: [] as string[] };
for (const file of readdirSync(docs).filter((name) => name.endsWith('.html'))) {
  const html = readFileSync(new URL(file, docs), 'utf8');
  for (const m of html.matchAll(
    /<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:ld\+)?json")[^>]*>([\s\S]*?)<\/script>/g,
  ))
    inline.script.push(file + ' ' + hash(m[1]!));
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g))
    inline.style.push(file + ' ' + hash(m[1]!));
}

describe('site Content-Security-Policy', () => {
  it('does not allow unsafe-inline', () => {
    expect(directive('script-src')).not.toContain('unsafe-inline');
    expect(directive('style-src')).not.toContain('unsafe-inline');
  });
  it('includes the dashboard preset-recovery script hash', () => {
    expect(directive('script-src')).toContain(
      "'sha256-ASSRhNm9vPJo0mDA99+8zZAqUDrAQLRAEBJ3Pl5GyX4='",
    );
  });
  it('lists a hash for every inline script and style (update docs/_headers after editing them)', () => {
    for (const entry of inline.script)
      expect(directive('script-src'), entry).toContain(entry.split(' ')[1]);
    for (const entry of inline.style)
      expect(directive('style-src'), entry).toContain(entry.split(' ')[1]);
  });
  it('has no inline style attributes or event handlers in pages', () => {
    for (const file of readdirSync(docs).filter((name) => name.endsWith('.html'))) {
      const html = readFileSync(new URL(file, docs), 'utf8');
      expect(/\sstyle="/.test(html), file).toBe(false);
      expect(/\son[a-z]+="/.test(html), file).toBe(false);
    }
  });
  it('allows the Sentry and PostHog browser endpoints', () => {
    expect(directive('script-src')).toContain('https://browser.sentry-cdn.com');
    expect(directive('script-src')).toContain('https://eu-assets.i.posthog.com');
    expect(directive('connect-src')).toContain('https://*.ingest.de.sentry.io');
    expect(directive('connect-src')).toContain('https://eu.i.posthog.com');
  });
  it('sends COOP same-origin', () => {
    expect(headers).toContain('Cross-Origin-Opener-Policy: same-origin');
  });
});
