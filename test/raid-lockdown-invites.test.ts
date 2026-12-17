import { describe, expect, it } from 'vitest';
import { describeDiscordError } from '../src/raid-runtime.js';

describe('lockdown error reporting', () => {
  it('includes the Discord error code and HTTP status', () => {
    const msg = describeDiscordError({ code: 50001, status: 403, message: 'Missing Access' });
    expect(msg).toBe('code 50001: Missing Access (HTTP 403)');
  });
});
