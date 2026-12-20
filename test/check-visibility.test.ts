import { describe, expect, it } from 'vitest';
import {
  channelAccessFailureNotice,
  channelVisibilityNotice,
  dedupePermissionNamesByBit,
  humanizePermissionName,
} from '../src/check-visibility.js';

describe('/check permission readability and channel visibility', () => {
  it('humanizes unknown permission identifiers in English and Spanish', () => {
    expect(humanizePermissionName('UseEmbeddedActivities', false)).toBe('Use Embedded Activities');
    expect(humanizePermissionName('UseEmbeddedActivities', true)).toBe('Usar actividades integradas');
    expect(humanizePermissionName('ViewGuildInsights', false)).toBe('View Guild Insights');
    expect(humanizePermissionName('ViewGuildInsights', true)).toBe('Ver estadísticas del servidor');
    expect(humanizePermissionName('ManageEmojisAndStickers', false)).toBe(
      'Manage Emojis and Stickers',
    );
    expect(humanizePermissionName('ManageEmojisAndStickers', true)).toBe(
      'Gestionar emojis y stickers',
    );
  });

  it('deduplicates aliased permission flags by bit value in both locales', () => {
    const permissions = [
      'ManageGuildExpressions',
      'ManageEmojisAndStickers',
      'CreateGuildExpressions',
      'ManageChannels',
    ];
    const bits: Record<string, bigint> = {
      ManageGuildExpressions: 1n << 30n,
      ManageEmojisAndStickers: 1n << 30n,
      CreateGuildExpressions: 1n << 30n,
      ManageChannels: 1n << 4n,
    };
    const unique = dedupePermissionNamesByBit(permissions, (name) => bits[name]);

    expect(unique).toEqual(['ManageGuildExpressions', 'ManageChannels']);
    expect(unique.map((name) => humanizePermissionName(name, false))).toEqual([
      'Manage Expressions',
      'Manage Channels',
    ]);
    expect(unique.map((name) => humanizePermissionName(name, true))).toEqual([
      'Gestionar expresiones',
      'Gestionar canales',
    ]);
  });

  it('explains private-channel visibility in both locales when @everyone is denied', () => {
    const overwrites = [{ targetId: 'guild-1', type: 'role', deny: ['ViewChannel'] }];
    expect(channelVisibilityNotice(overwrites, 'guild-1', true, false)).toContain(
      '@everyone cannot view it',
    );
    expect(channelVisibilityNotice(overwrites, 'guild-1', true, true)).toContain(
      '@everyone no puede verlo',
    );
  });

  it('explains when Hexguard itself cannot view the channel in both locales', () => {
    expect(channelVisibilityNotice([], 'guild-1', false, false)).toContain(
      "Hexguard can't see this channel; give it View Channel to check it",
    );
    expect(channelVisibilityNotice([], 'guild-1', false, true)).toContain(
      'Hexguard no puede ver este canal; dale Ver canal para comprobarlo',
    );
  });

  it('shows the View Channel guidance when fetching fails or the bot cannot view the channel', () => {
    expect(channelAccessFailureNotice(true, false, false)).toContain(
      "Hexguard can't see this channel; give it View Channel to check it",
    );
    expect(channelAccessFailureNotice(false, false, true)).toContain(
      'Hexguard no puede ver este canal; dale Ver canal para comprobarlo',
    );
    expect(channelAccessFailureNotice(false, true, false)).toBeNull();
  });

  it('does not label a channel private when @everyone can view it', () => {
    expect(
      channelVisibilityNotice(
        [{ targetId: 'guild-1', type: 'role', deny: [] }],
        'guild-1',
        true,
        false,
      ),
    ).toBeNull();
  });
});
