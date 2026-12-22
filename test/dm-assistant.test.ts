import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DM_AI_POLICY_VERSION,
  DM_ASSISTANT_POLICY,
  isSpanishRequest,
  noFixesReply,
  selectAllowedFixIds,
} from '../src/dm-assistant.js';

describe('DM assistant safety policy', () => {
  it('invalidates prior consent when the 14+ eligibility notice changes', () => {
    expect(DM_AI_POLICY_VERSION).toBe('2.1-workers-ai-age-14');
  });

  it('uses the 14+ consent wording in the DM flow and bilingual legal notices', () => {
    const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    const terms = readFileSync(new URL('../docs/terms.html', import.meta.url), 'utf8');
    const privacy = readFileSync(new URL('../docs/privacy.html', import.meta.url), 'utf8');

    expect(source).toContain('I am 14+ and agree');
    expect(source).toContain('confirm that you are **14 or older**');
    expect(source).toContain(
      'Confirm that you are 14 or older and agree to Cloudflare Workers AI processing first.',
    );
    expect(source).toContain('Confirm the age (14+) and Cloudflare Workers AI processing notice');
    expect(source).toContain('You confirmed that you are 14 or older');
    expect(source).not.toContain('18 or older');
    expect(source).not.toContain('I am 18+ and agree');

    expect(terms).toContain('users aged 14 or over');
    expect(terms).toContain('usuarios de 14 años o más');
    expect(terms).toContain('Article 7 LOPDGDD');
    expect(terms).toContain('artículo 7 de la LOPDGDD');
    expect(terms).toContain('menores que hayan cumplido 14 años');
    expect(terms).not.toContain('18 or over');
    expect(terms).not.toContain('18 años o más');

    expect(privacy).toContain('users aged 14 or over');
    expect(privacy).toContain('usuarios de 14 años o más');
    expect(privacy).not.toContain('18 or over');
    expect(privacy).not.toContain('18 años o más');
  });
  it('marks the DM AI assistant as disabled and keeps its consent-gated Workers AI disclosures in privacy policy v1.14', () => {
    const privacy = readFileSync(new URL('../docs/privacy.html', import.meta.url), 'utf8');
    const assistantDisclosures = privacy
      .split(/\r?\n/)
      .filter((line) =>
        /DM AI assistant|DM AI|asistente IA por DM|asistente opcional de IA por DM|asistente opcional por DM|dm_ai_usage|dm_ai_consents/i.test(
          line,
        ),
      )
      .join('\n');

    expect(privacy).toContain('data-en="Version 1.14 · Effective 20 December 2026"');
    expect(privacy).toContain('data-es="Versión 1.14 · Vigente desde el 20 de diciembre de 2026"');
    expect(privacy).toContain('Version 1.14, effective 20 December 2026.');
    expect(privacy).toContain('Versión 1.14, vigente desde el 20 de diciembre de 2026.');
    expect(privacy).toContain('The DM AI assistant is currently disabled and not offered.');
    expect(privacy).toContain('El asistente de IA por DM está desactivado y no se ofrece.');
    expect(assistantDisclosures).toContain('Article 6(1)(a) GDPR');
    expect(assistantDisclosures).toContain('Article 7 LOPDGDD');
    expect(assistantDisclosures).toContain('aged 14 or over');
    expect(assistantDisclosures).toContain('up to 30 minutes');
    expect(assistantDisclosures).toContain('no conversation transcript is stored');
    expect(assistantDisclosures).toContain('dm_ai_consents');
    expect(assistantDisclosures).toContain('dm_ai_usage');
    expect(assistantDisclosures).toContain('Cloudflare does not use this content to train models');
    expect(assistantDisclosures).toContain('does not retain inputs or outputs after the request');
    expect(assistantDisclosures).toMatch(/without (this|that) consent/i);
  });

  it('uses DMs without the Message Content privileged intent', () => {
    expect(DM_ASSISTANT_POLICY.intents).toEqual(['DirectMessages']);
    expect(DM_ASSISTANT_POLICY.partials).toEqual(['Channel']);
  });

  it('is limited to ten daily assistant requests and memory-only sessions', () => {
    expect(DM_ASSISTANT_POLICY.dailyLimit).toBe(10);
    expect(DM_ASSISTANT_POLICY.sessionStorage).toBe('memory-only');
    expect(DM_ASSISTANT_POLICY.quotaStorage).toBe('daily-counter-only');
  });

  it('allows only exact IDs already present in /fix and deduplicates them', () => {
    expect(
      selectAllowedFixIds(['role-1', 'role-1', 'explicit-filter'], ['role-1', 'explicit-filter']),
    ).toEqual(['role-1', 'explicit-filter']);
    expect(selectAllowedFixIds(['invented-action'], ['role-1'])).toBeNull();
  });

  it('rejects malformed model output and caps the plan at five actions', () => {
    expect(selectAllowedFixIds('role-1', ['role-1'])).toBeNull();
    expect(
      selectAllowedFixIds(['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'b', 'c', 'd', 'e', 'f']),
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('detects Spanish requests with whole-word matching', () => {
    expect(isSpanishRequest('quiero arreglar la seguridad del servidor')).toBe(true);
    expect(isSpanishRequest('puedes revisar los permisos del canal')).toBe(true);
    expect(isSpanishRequest('server settings')).toBe(false);
    expect(isSpanishRequest('canalizacion')).toBe(false);
  });

  it("returns a friendly no-fixes message with the current score in the user's language", () => {
    expect(noFixesReply(94, false)).toBe(
      'Your server looks good, nothing to fix. Current audit score: 94/100.',
    );
    expect(noFixesReply(87, true)).toBe(
      'Tu servidor está bien, no hay nada que arreglar. Puntuación de auditoría actual: 87/100.',
    );
  });

  it('requires confirmation and provides undo', () => {
    expect(DM_ASSISTANT_POLICY.confirmationRequired).toBe(true);
    expect(DM_ASSISTANT_POLICY.undoAvailable).toBe(true);
    expect(DM_ASSISTANT_POLICY.allowedActionsSource).toBe('buildFixActions');
  });
});
