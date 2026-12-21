import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const docsDirectory = fileURLToPath(new URL('../docs/', import.meta.url));
const trustPagePath = resolve(docsDirectory, 'trust.html');
const trustPage = readFileSync(trustPagePath, 'utf8');
const trustStylesheet = readFileSync(resolve(docsDirectory, 'style.css'), 'utf8');
const siteScript = readFileSync(resolve(docsDirectory, 'site.js'), 'utf8');

describe('Trust & Safety page', () => {
  it('exists and documents the live Recommended permission integer', () => {
    expect(existsSync(trustPagePath)).toBe(true);
    expect(trustPage).toContain('1495454051478');
    expect(trustPage).toContain('permissions=1495454051510');
    expect(trustPage).toContain('The default invite is enough for core anti-nuke and anti-raid protection.');
    expect(trustPage).toContain('17 permissions · no Administrator · no Manage Server</span>');
    expect(trustPage).toContain(
      '<a class="invite-perms-link" href="https://discord.com/oauth2/authorize?client_id=1582424101820305470&amp;permissions=1495454051510&amp;integration_type=0&amp;scope=bot+applications.commands"',
    );
    expect(trustPage.indexOf('class="invite-perms-link"')).toBeGreaterThan(
      trustPage.indexOf('id="permissions"'),
    );
    expect(trustPage.indexOf('class="invite-perms-link"')).toBeLessThan(
      trustPage.indexOf('<div class="data-table-wrap">'),
    );
    expect(
      trustPage.slice(0, trustPage.indexOf('<main')).match(/class="invite-perms-link"/g),
    ).toBeNull();
    expect(trustPage).toContain('MessageContent');
    expect(trustPage).toContain('GuildMembers');
    expect(trustPage.match(/<tr><td data-label="Permission"/g)).toHaveLength(17);
  });

  it('embeds the controlled-test demo video without autoplay', () => {
    expect(trustPage).toContain('src="media/hexguard-raid-nuke-test.mp4"');
    expect(existsSync(resolve(docsDirectory, 'media/hexguard-raid-nuke-test.mp4'))).toBe(true);
    expect(trustPage).not.toMatch(/<video[^>]*\bautoplay\b/);
    expect(trustPage).not.toContain('Demo video coming soon.');
  });

  it('provides Spanish labels for every responsive trust-table cell', () => {
    const labeledCells = Array.from(trustPage.matchAll(/<td\b[^>]*>/g), (match) => match[0]).filter(
      (cell) => /\bdata-label=/.test(cell),
    );

    expect(labeledCells.length).toBeGreaterThan(0);
    for (const cell of labeledCells) {
      expect(cell, 'Every responsive table cell needs a Spanish label').toMatch(/\bdata-label-es=/);
    }

    expect(trustPage).toContain('data-en="Raid flood" data-es="Flood de raid"');
    expect(trustPage).toContain('data-en="Nuke" data-es="Nuke (borrado masivo)"');
    expect(siteScript).toContain('document.documentElement.lang=lang');
    expect(trustStylesheet).toContain("html[lang='es'] .data-table td[data-label-es]::before");
    expect(trustStylesheet).toContain("html[lang='es'] .comparison td[data-label-es]:not(:first-child)::before");
  });

  it('keeps the ambient background glow within narrow viewports', () => {
    expect(trustStylesheet).toContain(
      '.ambient-two{right:0;left:auto;transform:none;width:min(420px,70vw);height:min(420px,70vw);max-width:100vw}',
    );
    expect(trustStylesheet).toContain('html,body{max-width:100%;overflow-x:clip}');
  });

  it('resolves every local link and fragment on the page', () => {
    const links = Array.from(trustPage.matchAll(/href=["']([^"']+)["']/g), (match) => match[1]);

    for (const href of links) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue;

      const targetUrl = new URL(href, 'https://hexguard.test/docs/trust.html');
      const relativePath = targetUrl.pathname.replace(/^\/docs\//, '');
      const targetName = decodeURIComponent(relativePath) || 'index.html';
      const targetPath = resolve(docsDirectory, targetName);

      expect(targetPath.startsWith(docsDirectory)).toBe(true);
      expect(existsSync(targetPath), `Missing local target for ${href}`).toBe(true);

      if (targetUrl.hash) {
        const targetContent = readFileSync(targetPath, 'utf8');
        const fragment = decodeURIComponent(targetUrl.hash.slice(1));
        expect(
          targetContent.includes(`id="${fragment}"`) ||
            targetContent.includes(`name="${fragment}"`),
          `Missing fragment #${fragment} in ${targetName}`,
        ).toBe(true);
      }
    }
  });

  it('is linked from the navigation and Trust & Safety footer on site pages', () => {
    const pages = readdirSync(docsDirectory).filter((name) => name.endsWith('.html'));

    for (const page of pages) {
      const content = readFileSync(resolve(docsDirectory, page), 'utf8');

      if (content.includes('<nav id="home-navigation"')) {
        expect(content, `${page} is missing the Trust & Safety navigation link`).toMatch(
          /href="(?:https:\/\/hexguard\.pages\.dev\/)?trust\.html"/,
        );
      }

      if (content.includes('<nav class="footer-trust"')) {
        // The dashboard is also served from the bot host, so its footer uses absolute site URLs.
        expect(content, `${page} is missing the Trust & Safety footer link`).toMatch(
          /href="(?:https:\/\/hexguard\.pages\.dev\/)?trust\.html"/,
        );
      }
    }
  });
});
