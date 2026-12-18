import { describe, expect, it } from 'vitest';
import { canRestore, isRestoreAllowed } from '../src/restore-delegates.js';

describe('restore permission model', () => {
  it('allows the owner and delegates only', () => {
    expect(isRestoreAllowed('o', 'o', [])).toBe(true);
    expect(isRestoreAllowed('a', 'o', ['a'])).toBe(true);
    expect(isRestoreAllowed('x', 'o', ['a'])).toBe(false);
  });
  it('fails closed to owner-only when storage is unavailable', async () => {
    delete process.env.SUPABASE_URL;
    expect(await canRestore({ id: 'g', ownerId: 'o' }, 'o')).toBe(true);
    expect(await canRestore({ id: 'g', ownerId: 'o' }, 'admin')).toBe(false);
  });
});
