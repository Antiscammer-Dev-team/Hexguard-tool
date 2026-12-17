import { describe, expect, it } from 'vitest';
import { shouldLogWebhookNotFound } from '../src/message-flood-runtime.js';

describe('webhook not-found alert deduplication', () => {
  it('deduplicates the same webhook for five minutes', () => {
    expect(shouldLogWebhookNotFound('hook-test', 1_000)).toBe(true);
    expect(shouldLogWebhookNotFound('hook-test', 1_001)).toBe(false);
    expect(shouldLogWebhookNotFound('hook-test', 301_001)).toBe(true);
  });
});
