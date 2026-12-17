import { describe, expect, it } from 'vitest';
import {
  findMatchingDeleteExecutor,
  GHOST_PING_MAX_PER_GUILD,
  GHOST_PING_TTL_MS,
  GhostPingMonitor,
} from '../src/ghost-pings.js';

const metadata = (overrides: Partial<Parameters<GhostPingMonitor['record']>[0]> = {}) => ({
  guildId: 'guild-1',
  messageId: 'message-1',
  channelId: 'channel-1',
  authorId: 'author-1',
  authorIsBot: false,
  userIds: ['user-2'],
  roleIds: ['role-3'],
  mentionEveryone: false,
  ...overrides,
});

describe('Ghost Ping metadata monitor', () => {
  it('stores mention IDs only and returns them once when deleted inside the TTL', () => {
    const monitor = new GhostPingMonitor();
    expect(monitor.record(metadata(), 1_000)).toBe(true);
    expect(monitor.take('guild-1', 'message-1', 2_000)).toEqual({
      messageId: 'message-1',
      channelId: 'channel-1',
      authorId: 'author-1',
      userIds: ['user-2'],
      roleIds: ['role-3'],
      mentionEveryone: false,
      createdAt: 1_000,
    });
    expect(monitor.take('guild-1', 'message-1', 2_001)).toBeNull();
  });

  it('does not retain messages without mentions or messages authored by bots', () => {
    const monitor = new GhostPingMonitor();
    expect(monitor.record(metadata({ userIds: [], roleIds: [] }), 1_000)).toBe(false);
    expect(monitor.record(metadata({ authorIsBot: true }), 1_000)).toBe(false);
    expect(monitor.take('guild-1', 'message-1', 1_001)).toBeNull();
  });

  it('expires snapshots after two minutes and isolates guilds', () => {
    const monitor = new GhostPingMonitor();
    monitor.record(metadata(), 1_000);
    expect(monitor.take('guild-2', 'message-1', 2_000)).toBeNull();
    expect(monitor.take('guild-1', 'message-1', 1_000 + GHOST_PING_TTL_MS + 1)).toBeNull();
  });

  it('bounds each guild cache to the configured maximum', () => {
    const monitor = new GhostPingMonitor();
    for (let i = 0; i <= GHOST_PING_MAX_PER_GUILD; i++) {
      monitor.record(metadata({ messageId: 'message-' + i }), 1_000 + i);
    }
    expect(monitor.take('guild-1', 'message-0', 2_000)).toBeNull();
    expect(monitor.take('guild-1', 'message-' + GHOST_PING_MAX_PER_GUILD, 2_000)).not.toBeNull();
  });

  it('keeps monitoring disabled until explicitly configured and clears it on opt-out', () => {
    const monitor = new GhostPingMonitor();
    expect(monitor.getSettings('guild-1')).toEqual({ enabled: false, logChannelId: null });
    monitor.configure('guild-1', 'log-1');
    expect(monitor.getSettings('guild-1')).toEqual({ enabled: true, logChannelId: 'log-1' });
    monitor.disable('guild-1');
    expect(monitor.getSettings('guild-1')).toEqual({ enabled: false, logChannelId: null });
  });

  it('only matches a recent deletion audit entry for the same author and channel', () => {
    const now = 50_000;
    const entries = [
      { targetId: 'other-author', executorId: 'mod-1', channelId: 'channel-1', createdTimestamp: now - 1_000 },
      { targetId: 'author-1', executorId: 'mod-2', channelId: 'other-channel', createdTimestamp: now - 1_000 },
      { targetId: 'author-1', executorId: 'mod-3', channelId: 'channel-1', createdTimestamp: now - 20_000 },
      { targetId: 'author-1', executorId: 'mod-4', channelId: 'channel-1', createdTimestamp: now - 2_000 },
    ];
    expect(findMatchingDeleteExecutor(entries, 'author-1', 'channel-1', now)).toBe('mod-4');
    expect(findMatchingDeleteExecutor(entries.slice(0, 3), 'author-1', 'channel-1', now)).toBeNull();
  });
});
