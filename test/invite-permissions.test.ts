import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { INVITE_LINKS, INVITE_PERMISSION_BITS } from '../src/invite-permissions.js';

describe('invite permission tiers', () => {
  it('locks the exact permission bitfields', () => {
    expect(INVITE_PERMISSION_BITS.auditOnly.toString()).toBe('85120');
    expect(INVITE_PERMISSION_BITS.recommended.toString()).toBe('1495454051478');
    expect(INVITE_PERMISSION_BITS.full.toString()).toBe('1495454051510');
  });

  it('includes Manage Messages in Recommended and Full without Administrator', () => {
    expect(INVITE_PERMISSION_BITS.recommended & PermissionFlagsBits.ManageMessages).toBe(
      PermissionFlagsBits.ManageMessages,
    );
    expect(INVITE_PERMISSION_BITS.full & PermissionFlagsBits.ManageMessages).toBe(
      PermissionFlagsBits.ManageMessages,
    );
    for (const bits of Object.values(INVITE_PERMISSION_BITS))
      expect(bits & PermissionFlagsBits.Administrator).toBe(0n);
    expect(INVITE_PERMISSION_BITS.full ^ INVITE_PERMISSION_BITS.recommended).toBe(
      PermissionFlagsBits.ManageGuild,
    );
  });

  it('uses both OAuth scopes on every invite', () => {
    for (const url of Object.values(INVITE_LINKS))
      expect(url).toContain('&integration_type=0&scope=bot+applications.commands');
  });

  it('uses Recommended as the website default invite', () => {
    expect(INVITE_LINKS.recommended).toBe(
      'https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=1495454051478&integration_type=0&scope=bot+applications.commands',
    );
  });
});
