import { describe, expect, it } from 'vitest';
import {
  countSocQueueMetrics,
  getSocQueueRetentionCutoff,
  hasUnconfiguredAdministratorRole,
  isSocQueueChannelAllowed,
  isSocQueuePrincipalAllowed,
  SOC_QUEUE_RETENTION_DAYS,
  type TicketCase,
} from '../src/tickets.js';
import {
  buildSocQueueCaseEmbed,
  buildSocQueueMetricsEmbed,
  buildSocQueueStaffRolesSetupMessage,
} from '../src/soc-queue.js';

describe('private SOC queue access policy', () => {
  it('allows only Hexguard and configured staff roles, never @everyone or ordinary members', () => {
    const guildId = 'guild-everyone';
    const botId = 'hexguard-bot';
    const staffRoles = ['moderator-role', 'security-role'];

    expect(isSocQueuePrincipalAllowed(botId, guildId, botId, staffRoles)).toBe(true);
    expect(isSocQueuePrincipalAllowed('moderator-role', guildId, botId, staffRoles)).toBe(true);
    expect(isSocQueuePrincipalAllowed('security-role', guildId, botId, staffRoles)).toBe(true);
    expect(isSocQueuePrincipalAllowed(guildId, guildId, botId, staffRoles)).toBe(false);
    expect(isSocQueuePrincipalAllowed('ordinary-member', guildId, botId, staffRoles)).toBe(false);
  });
});

it('rejects public ticket-intake channels as SOC queue destinations', () => {
  expect(isSocQueueChannelAllowed('public-intake', ['public-intake'])).toBe(false);
  expect(isSocQueueChannelAllowed('private-soc', ['public-intake'])).toBe(true);
});

it('requires Administrator roles to be explicitly included in staff access', () => {
  expect(hasUnconfiguredAdministratorRole(['admin-role', 'other-admin'], ['staff-role'])).toBe(true);
  expect(hasUnconfiguredAdministratorRole(['admin-role'], ['admin-role'])).toBe(false);
});

describe('SOC queue privacy and retention', () => {
  it('shows only the case ID and status, never requester or ticket details', () => {
    const ticket: TicketCase = {
      id: 7,
      case_number: 'HG-2026-0007',
      guild_id: 'guild-1',
      department_key: 'report',
      user_id: 'private-user-id',
      username: 'Private Requester',
      subject: 'Private incident subject',
      details: 'Private incident details',
      status: 'open',
      thread_id: null,
      queue_message_id: 'message-1',
      assigned_staff_id: null,
      decision_reason: null,
      closed_at: null,
      created_at: '2026-12-17T12:00:00.000Z',
    };
    const rendered = JSON.stringify(buildSocQueueCaseEmbed(ticket).toJSON());

    expect(rendered).toContain('HG-2026-0007');
    expect(rendered).toContain('Open');
    expect(rendered).not.toContain('Private Requester');
    expect(rendered).not.toContain('Private incident subject');
    expect(rendered).not.toContain('Private incident details');
    expect(rendered).not.toContain('private-user-id');
  });

  it('keeps the metrics panel to three counts: open, claimed and recently resolved', () => {
    const metrics = countSocQueueMetrics(
      [
        { status: 'open', closed_at: null },
        { status: 'error', closed_at: null },
        { status: 'claimed', closed_at: null },
        { status: 'closed', closed_at: '2026-12-10T12:00:00.000Z' },
        { status: 'approved', closed_at: '2026-10-01T12:00:00.000Z' },
        { status: 'denied', closed_at: '2026-12-01T12:00:00.000Z' },
      ],
      new Date('2026-12-17T12:00:00.000Z'),
    );

    expect(metrics).toEqual({ open: 2, claimed: 1, resolved: 2 });
    expect(buildSocQueueMetricsEmbed(metrics).toJSON().fields).toHaveLength(3);
  });

  it('retains queue cards for exactly 45 days', () => {
    expect(SOC_QUEUE_RETENTION_DAYS).toBe(45);
    expect(getSocQueueRetentionCutoff(new Date('2026-12-17T12:00:00.000Z'))).toBe(
      '2026-11-02T12:00:00.000Z',
    );
  });
});

describe('SOC queue staff setup guidance', () => {
  it('names the exact /tickets setup command in English and Spanish', () => {
    expect(buildSocQueueStaffRolesSetupMessage(false)).toContain('/tickets setup');
    expect(buildSocQueueStaffRolesSetupMessage(true)).toContain('/tickets setup');
    expect(buildSocQueueStaffRolesSetupMessage(true)).toContain('Primero configura');
  });
});

import { readFileSync as readSocSource } from 'node:fs';
describe('SOC queue deferred button replies', () => {
  it('edits via editReply, never i.message.edit', () => {
    const src = readSocSource(new URL('../src/soc-queue.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('i.message.edit(');
  });
});
