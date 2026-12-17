import { describe, expect, it } from 'vitest';
import { isDmAiEnabled } from '../src/dm-ai-config.js';

describe('DM AI feature flag', () => {
  it('is disabled when the flag is missing or false', () => {
    expect(isDmAiEnabled(undefined)).toBe(false);
    expect(isDmAiEnabled('false')).toBe(false);
    expect(isDmAiEnabled('')).toBe(false);
  });

  it('is enabled only by an explicit true value', () => {
    expect(isDmAiEnabled('true')).toBe(true);
    expect(isDmAiEnabled(' TRUE ')).toBe(true);
    expect(isDmAiEnabled('1')).toBe(false);
    expect(isDmAiEnabled('yes')).toBe(false);
  });
});
