import { describe, expect, it } from 'vitest';
import { INVITE_LINKS } from '../src/invite-permissions.js';
import { buildSetupInviteHint } from '../src/setup-wizard.js';

describe('/setup guided review Full invite hint', () => {
  it('shows the Full invite when Manage Server is missing in both locales', () => {
    expect(buildSetupInviteHint(false, false)).toContain(
      '[Full invite](' + INVITE_LINKS.full + ')',
    );
    expect(buildSetupInviteHint(false, true)).toContain(
      '[Invitación Full](' + INVITE_LINKS.full + ')',
    );
  });

  it('does not show the Full invite when Manage Server is already granted', () => {
    expect(buildSetupInviteHint(true, false)).toBe('');
    expect(buildSetupInviteHint(true, true)).toBe('');
  });
});
