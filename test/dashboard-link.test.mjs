import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('public dashboard landing page', () => {
  it('links the primary bilingual CTA directly to the live Render dashboard', () => {
    const html = readFileSync(new URL('../docs/dashboard.html', import.meta.url), 'utf8');
    expect(html).toContain('href="https://hexguard-4uhp.onrender.com"');
    expect(html).toContain('data-en="Open dashboard"');
    expect(html).toContain('data-es="Abrir panel"');
    expect(html).not.toContain('class="button primary" href="#dashboard" data-panel-link');
    expect(html).toContain('<a href="dashboard.html" data-en="Dashboard" data-es="Panel">Dashboard</a>');
  });
});
