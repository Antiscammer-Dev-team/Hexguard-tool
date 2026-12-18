import { describe, expect, it } from 'vitest';
import { CHAIN_WINDOW_MS, PreNukeChain, isLowTrust } from '../src/prenuke-chain.js';

const now = 10_000_000_000;
describe('pre-nuke chain', () => {
  it('flags a bot add by a low-trust account that was just given a privileged role', () => {
    const c = new PreNukeChain();
    c.recordPrivilegedGrant('g', 'u', true, now);
    expect(c.isChain('g', 'u', now + 60_000)).toBe(true);
    expect(c.isChain('g', 'u', now + CHAIN_WINDOW_MS + 1)).toBe(false);
    expect(c.isChain('g', 'other', now)).toBe(false);
  });
  it('ignores grants to established members', () => {
    const c = new PreNukeChain();
    c.recordPrivilegedGrant('g', 'u', false, now);
    expect(c.isChain('g', 'u', now)).toBe(false);
  });
  it('treats new accounts and fresh joins as low trust', () => {
    expect(
      isLowTrust(
        { createdTimestamp: now - 2 * 86_400_000, joinedTimestamp: now - 30 * 86_400_000 },
        now,
      ),
    ).toBe(true);
    expect(
      isLowTrust(
        { createdTimestamp: now - 400 * 86_400_000, joinedTimestamp: now - 3_600_000 },
        now,
      ),
    ).toBe(true);
    expect(
      isLowTrust(
        { createdTimestamp: now - 400 * 86_400_000, joinedTimestamp: now - 30 * 86_400_000 },
        now,
      ),
    ).toBe(false);
  });
});
