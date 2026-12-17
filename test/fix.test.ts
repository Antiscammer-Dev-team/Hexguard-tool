import { describe, expect, it } from 'vitest';
import { buildFixActions } from '../src/fix.js';
import { cleanGuild, messyGuild } from './fixtures.js';

describe('buildFixActions', () => {
  it('offers only explicit, reversible server-setting changes', () => {
    const snapshot = {
      ...messyGuild(),
      explicitContentFilter: 0,
      defaultMessageNotifications: 0,
      afkTimeout: 60,
    };
    const actions = buildFixActions(snapshot);
    expect(
      actions.filter((action) => action.kind === 'guild-setting').map((action) => action.id),
    ).toEqual(['explicit-filter']);
  });

  it('groups sensitive permissions by editable role and skips managed roles', () => {
    const actions = buildFixActions(messyGuild()).filter(
      (action) => action.kind === 'role-permissions',
    );
    expect(actions.map((action) => action.roleName)).not.toContain('Admin');
    expect(actions.map((action) => action.roleName)).not.toContain('Security Core');
    expect(
      actions.some((action) => action.kind === 'role-permissions' && action.roleName === 'Admin'),
    ).toBe(false);
  });

  it('never offers changes to owner roles or the highest human Administrator role', () => {
    const actions = buildFixActions(messyGuild()).filter(
      (action) => action.kind === 'role-permissions',
    );
    expect(actions.some((action) => action.roleId === 'admin')).toBe(false);
  });

  it('offers no changes for a clean snapshot', () => {
    expect(buildFixActions(cleanGuild())).toEqual([]);
  });

  it('requires a second confirmation before removing Administrator from a broad non-owner role', () => {
    const snapshot = messyGuild();
    snapshot.roles.push({
      id: 'staff-admin',
      name: 'Staff Admin',
      position: 8,
      permissions: ['Administrator', 'ManageGuild'],
      managed: false,
      memberCount: 1,
    });
    // Broad = at least 3 humans; a 1–2 person admin role is normal and not offered as a fix.
    snapshot.members.find((member) => member.id === '2')?.roleIds.push('staff-admin');
    for (const id of ['3', '4'])
      snapshot.members.push({
        id,
        name: 'staff ' + id,
        bot: false,
        roleIds: [snapshot.id, 'staff-admin'],
      });
    const action = buildFixActions(snapshot).find(
      (item) => item.kind === 'role-permissions' && item.roleId === 'staff-admin',
    );
    expect(action?.kind).toBe('role-permissions');
    if (action?.kind === 'role-permissions') expect(action.requiresDoubleConfirmation).toBe(true);
  });
  it('supports Spanish and English action copy', () => {
    const snapshot = { ...cleanGuild(), explicitContentFilter: 0 };
    expect(buildFixActions(snapshot, 'es')[0].title).toContain('Elevar');
    expect(buildFixActions(snapshot, 'en')[0].title).toContain('Raise');
  });
});
