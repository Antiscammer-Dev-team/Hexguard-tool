import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const redirects = readFileSync(new URL('../docs/_redirects', import.meta.url), 'utf8');

describe('Cloudflare Pages redirects', () => {
  it('forwards auth routes to the Render OAuth handler with a temporary redirect', () => {
    expect(redirects).toContain(
      '/auth/* https://hexguard-4uhp.onrender.com/auth/:splat 302',
    );
  });
});
