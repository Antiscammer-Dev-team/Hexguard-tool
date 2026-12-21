import * as Sentry from '@sentry/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushTelemetry, initializeSentry, scrubTelemetryData, scrubTelemetryText } from '../src/telemetry.js';

vi.mock('@sentry/node', () => ({
  init: vi.fn(),
  captureException: vi.fn(),
  flush: vi.fn().mockResolvedValue(true),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Sentry telemetry privacy scrubber', () => {
  it('redacts the configured Discord token, token-shaped strings and snowflakes', () => {
    const configuredToken = 'configured-discord-token-value';
    const tokenLike = 'M'.repeat(25) + '.' + 'A'.repeat(6) + '.' + 'B'.repeat(27);
    const result = scrubTelemetryText(
      'token=' + configuredToken + ' other=' + tokenLike + ' user=123456789012345678',
      configuredToken,
    );

    expect(result).not.toContain(configuredToken);
    expect(result).not.toContain(tokenLike);
    expect(result).not.toContain('123456789012345678');
    expect(result).toContain('[REDACTED_DISCORD_TOKEN]');
    expect(result).toContain('[REDACTED_DISCORD_ID]');
  });

  it('keeps error messages while redacting Discord message content and identifiers', () => {
    const tokenLike = 'M'.repeat(25) + '.' + 'A'.repeat(6) + '.' + 'B'.repeat(27);
    const result = scrubTelemetryData({
      message: 'Request failed for user 123456789012345678 with token ' + tokenLike,
      exception: { values: [{ value: 'thrown error for 123456789012345679 with token ' + tokenLike }] },
      request: {
        data: { content: 'private message text' },
        user_id: '123456789012345678',
        guildId: '123456789012345679',
      },
      safe: 'ordinary diagnostic text',
    });

    expect(result).toMatchObject({
      message: 'Request failed for user [REDACTED_DISCORD_ID] with token [REDACTED_DISCORD_TOKEN]',
      exception: {
        values: [
          { value: 'thrown error for [REDACTED_DISCORD_ID] with token [REDACTED_DISCORD_TOKEN]' },
        ],
      },
      request: {
        data: { content: '[REDACTED_MESSAGE_CONTENT]' },
        user_id: '[REDACTED_DISCORD_ID]',
        guildId: '[REDACTED_DISCORD_ID]',
      },
      safe: 'ordinary diagnostic text',
    });
  });
});

describe('Sentry initialization', () => {
  it('is a no-op when SENTRY_DSN is unset', () => {
    expect(initializeSentry({})).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('initializes only with a configured DSN and disables default PII', () => {
    expect(
      initializeSentry({
        SENTRY_DSN: 'https://public@example.ingest.sentry.io/1',
        DISCORD_TOKEN: 'configured-token',
        NODE_ENV: 'test',
      }),
    ).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: 'https://public@example.ingest.sentry.io/1',
        environment: 'test',
        tracesSampleRate: 0.1,
        dataCollection: expect.objectContaining({
          userInfo: false,
          cookies: false,
          httpBodies: [],
          stackFrameVariables: false,
        }),
      }),
    );
  });

  it('scrubs IDs from performance spans', () => {
    initializeSentry({ SENTRY_DSN: 'https://public@example.ingest.sentry.io/1' });
    const options = vi.mocked(Sentry.init).mock.calls[0]![0]!;
    const span = options.beforeSendSpan!({
      name: 'GET /api/guilds/123456789012345678',
      attributes: { 'url.full': 'https://x.test/?user_id=eq.123456789012345678' },
    } as never);
    expect(JSON.stringify(span)).not.toContain('123456789012345678');
  });
});
