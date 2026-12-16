import { describe, it, expect } from 'vitest';
import { buildAuditPages } from '../src/embed.js';
describe('audit pagination', () => {
  it('shows a summary first and preserves every finding across category pages', () => {
    const findings = Array.from({ length: 70 }, (_, index) => ({
      rule: 'fixture',
      severity: index % 2 ? ('warning' as const) : ('critical' as const),
      title: 'Finding ' + index,
      detail: 'Evidence '.repeat(80),
      category: 'roles' as const,
    }));
    const pages = buildAuditPages('Pagination fixture', { score: 62, findings });
    expect(pages.length).toBeGreaterThan(2);
    expect(pages[0].data.title).toContain('Pagination fixture');
    expect(pages[0].data.fields?.some((field) => field.name === 'Critical')).toBe(true);
    const titles = pages
      .slice(1)
      .flatMap((page) => (page.data.fields ?? []).map((field) => field.name));
    for (let index = 0; index < 70; index++)
      expect(titles.some((title) => title.includes('Finding ' + index))).toBe(true);
    expect(
      pages.some((page) =>
        (page.data.fields ?? []).some(
          (field) => field.value.includes('+') && field.value.includes('más'),
        ),
      ),
    ).toBe(false);
  });
});
