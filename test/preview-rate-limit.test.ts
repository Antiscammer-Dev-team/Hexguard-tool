import { describe, expect, it } from 'vitest';
import { createSlidingWindowLimiter } from '../src/preview-rate-limit.js';

describe('preview rate limiter', () => {
  it('blocks after the limit inside the window and recovers after it', () => {
    const limiter = createSlidingWindowLimiter({ limit: 3, windowMs: 1000 });
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('a', 10)).toBe(true);
    expect(limiter.allow('a', 20)).toBe(true);
    expect(limiter.allow('a', 30)).toBe(false);
    expect(limiter.allow('b', 30)).toBe(true);
    expect(limiter.allow('a', 1001)).toBe(true);
  });

  it('prunes stale keys when the map is full', () => {
    const limiter = createSlidingWindowLimiter({ limit: 1, windowMs: 100, maxKeys: 2 });
    limiter.allow('a', 0);
    limiter.allow('b', 0);
    limiter.allow('c', 500);
    expect(limiter.size()).toBe(1);
  });

  it('never grows past maxKeys even when all keys are active', () => {
    const limiter = createSlidingWindowLimiter({ limit: 5, windowMs: 1000, maxKeys: 3 });
    for (let i = 0; i < 10; i += 1) limiter.allow('k' + i, 0);
    expect(limiter.size()).toBeLessThanOrEqual(3);
  });
});
