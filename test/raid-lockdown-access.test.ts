import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { canLockChannel } from '../src/raid-runtime.js';

const perms = (...granted: bigint[]) => ({ has: (p: bigint) => granted.includes(p) });

describe('lockdown channel access', () => {
  it('locks channels Hexguard can see and manage', () => {
    expect(
      canLockChannel(
        perms(
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.SendMessages,
        ),
      ),
    ).toBe(true);
  });
  it('skips inaccessible channels instead of aborting', () => {
    expect(canLockChannel(perms(PermissionFlagsBits.ManageRoles))).toBe(false);
    expect(canLockChannel(null)).toBe(false);
  });
});
