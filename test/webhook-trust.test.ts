import { describe, expect, it } from 'vitest';
import {
  configurationCoverage,
  isTrustedWebhook,
} from '../src/rules/configurationCoverage.js';
import { localizeAuditFindings } from '../src/audit-localization.js';
import { messyGuild } from './fixtures.js';

describe('webhook trust', () => {
  it('trusts owner-created webhooks in hidden and writable channels', () => {
    const guild = messyGuild();
    const hidden = {
      name: 'Hidden owner webhook',
      creatorId: guild.ownerId,
      creatorName: 'owner',
      everyoneCanSend: false,
    };
    const writable = {
      name: 'Public owner webhook',
      creatorId: guild.ownerId,
      creatorName: 'owner',
      everyoneCanSend: true,
    };

    expect(isTrustedWebhook(guild, hidden)).toBe(true);
    expect(isTrustedWebhook(guild, writable)).toBe(true);
  });

  it('does not trust a member-created webhook in a hidden channel', () => {
    const guild = messyGuild();
    expect(
      isTrustedWebhook(guild, {
        name: 'Member webhook',
        creatorId: '2',
        creatorName: 'member',
        creatorIsBot: false,
        everyoneCanSend: false,
      }),
    ).toBe(false);
  });

  it('labels unknown creators and channels where @everyone can post', () => {
    const guild = messyGuild();
    guild.webhookCount = 2;
    guild.webhooks = [
      { name: 'Unknown webhook', everyoneCanSend: false },
      {
        name: 'Public member webhook',
        creatorId: '2',
        creatorName: 'member',
        creatorIsBot: false,
        everyoneCanSend: true,
      },
    ];

    const finding = configurationCoverage.run(guild).find((item) => item.rule === 'webhooks');
    const items = localizeAuditFindings(finding ? [finding] : [], 'en')[0]?.items ?? [];
    expect(items[0]).toContain('(unknown creator)');
    expect(items[1]).toContain('(member-made; @everyone can post here)');
  });

  it('does not count owner-created webhooks toward the untrusted critical threshold', () => {
    const guild = messyGuild();
    guild.webhookCount = 10;
    guild.webhooks = Array.from({ length: 10 }, (_, index) => ({
      name: 'Owner webhook ' + index,
      creatorId: guild.ownerId,
      creatorName: 'owner',
      everyoneCanSend: true,
    }));

    const finding = configurationCoverage.run(guild).find((item) => item.rule === 'webhooks');
    expect(finding?.severity).toBe('info');
    expect(localizeAuditFindings(finding ? [finding] : [], 'en')[0]?.items?.[0]).toContain(
      '(created by owner; @everyone can post here)',
    );
  });

  it('does not treat two missing application IDs as a Hexguard match', () => {
    const guild = messyGuild();
    guild.auditBotId = undefined;
    expect(
      isTrustedWebhook(guild, { name: 'No IDs', everyoneCanSend: false }),
    ).toBe(false);
  });

  it('does not trust an owner-authorized third-party OAuth webhook', () => {
    const guild = messyGuild();
    expect(
      isTrustedWebhook(guild, {
        name: 'OAuth webhook',
        creatorId: guild.ownerId,
        creatorIsBot: false,
        applicationId: 'third-party-app',
        everyoneCanSend: true,
      }),
    ).toBe(false);
  });

  it('keeps the owner public-channel warning as a separate info finding', () => {
    const guild = messyGuild();
    guild.webhookCount = 1;
    guild.webhooks = [{
      name: 'Public owner webhook',
      creatorId: guild.ownerId,
      creatorIsBot: false,
      everyoneCanSend: true,
    }];
    const findings = configurationCoverage.run(guild);
    expect(findings.find((item) => item.rule === 'webhooks')?.severity).toBe('info');
    expect(findings.find((item) => item.rule === 'webhook-public-owner-note')?.severity).toBe('info');
    expect(findings.find((item) => item.rule === 'webhook-public-owner-note')?.detail).toContain('Manage Webhooks');
  });

  it('does not infer member-made when creator bot metadata is missing', () => {
    const guild = messyGuild();
    guild.webhookCount = 1;
    guild.webhooks = [{ name: '[CI] bot', channelName: 'member-made', creatorId: 'unknown-type', everyoneCanSend: undefined }];
    const finding = configurationCoverage.run(guild).find((item) => item.rule === 'webhooks');
    const english = localizeAuditFindings(finding ? [finding] : [], 'en')[0];
    const spanish = localizeAuditFindings(finding ? [finding] : [], 'es')[0];
    expect(english?.items?.[0]).toContain('[CI] bot → #member-made (unknown creator; channel unknown)');
    expect(spanish?.items?.[0]).toContain('[CI] bot → #member-made (creador desconocido; canal desconocido)');
    expect(english?.items?.[0]).not.toContain('member-made;');
  });

  it('localizes all explicit webhook reason codes into Spanish', () => {
    const guild = messyGuild();
    guild.webhookCount = 5;
    guild.webhooks = [
      { name: 'Member', creatorId: 'member', creatorIsBot: false, everyoneCanSend: true },
      { name: 'Unknown', everyoneCanSend: undefined },
      { name: 'Unverified', creatorId: 'bot1', creatorIsBot: true, creatorVerifiedBot: false },
      { name: 'No permissions', creatorId: 'bot2', creatorIsBot: true, creatorVerifiedBot: true, creatorCanManageWebhooks: false },
      { name: 'Unknown channel', creatorId: 'member2', creatorIsBot: false, everyoneCanSend: undefined },
    ];
    const finding = configurationCoverage.run(guild).find((item) => item.rule === 'webhooks');
    const items = localizeAuditFindings(finding ? [finding] : [], 'es')[0]?.items ?? [];
    expect(items[0]).toContain('creado por un miembro');
    expect(items[0]).toContain('@everyone puede publicar aquí');
    expect(items[1]).toContain('creador desconocido');
    expect(items[2]).toContain('bot no verificado');
    expect(items[3]).toContain('el bot no tiene Gestionar webhooks');
    expect(items[4]).toContain('canal desconocido');
  });

  it('restores critical fallback severity when the webhook list is unavailable', () => {
    const guild = messyGuild();
    guild.webhookCount = 10;
    guild.webhooks = undefined;
    expect(configurationCoverage.run(guild).find((item) => item.rule === 'webhooks')?.severity).toBe('critical');
    guild.webhookCount = 9;
    expect(configurationCoverage.run(guild).find((item) => item.rule === 'webhooks')?.severity).toBe('warning');
  });
});
