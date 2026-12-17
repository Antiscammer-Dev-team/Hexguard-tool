import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits as P } from 'discord.js';
import { grantablePermissions } from '../src/fix-executor.js';

const guildId = '1583030263045431399';

describe('/fix only touches permissions Hexguard can grant back', () => {
  it('ignores perms the bot only has through @everyone', () => {
    // @everyone has MentionEveryone + ManageWebhooks; Hexguard role has ManageWebhooks but not MentionEveryone.
    const bits = grantablePermissions(
      [
        { id: guildId, permissions: P.MentionEveryone | P.ManageWebhooks },
        { id: 'hexguard', permissions: P.ManageRoles | P.ManageWebhooks },
      ],
      guildId,
    );
    expect(bits & P.MentionEveryone).toBe(0n);
    expect(bits & P.ManageWebhooks).toBe(P.ManageWebhooks);
  });

  it('Administrator on a bot role grants everything', () => {
    const bits = grantablePermissions([{ id: 'hexguard', permissions: P.Administrator }], guildId);
    expect(bits & P.MentionEveryone).toBe(P.MentionEveryone);
  });

  it('Administrator on @everyone does not count', () => {
    const bits = grantablePermissions(
      [
        { id: guildId, permissions: P.Administrator },
        { id: 'hexguard', permissions: P.ManageRoles },
      ],
      guildId,
    );
    expect(bits & P.MentionEveryone).toBe(0n);
  });
});
