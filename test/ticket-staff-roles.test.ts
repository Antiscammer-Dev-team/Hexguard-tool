import { describe, expect, it } from 'vitest';
import { buildStaffRoleMenu, TICKET_STAFF_ROLES_ID } from '../src/tickets-interactions.js';

describe('ticket staff role menu', () => {
  it('is a role select of up to 5 with current roles preselected', () => {
    const json = buildStaffRoleMenu(['111111111111111111', '222222222222222222'], false).toJSON();
    const menu = json.components[0] as any;
    expect(menu.custom_id).toBe(TICKET_STAFF_ROLES_ID);
    expect(menu.max_values).toBe(5);
    expect(menu.min_values).toBe(0);
    expect(menu.default_values.map((v: any) => v.id)).toEqual([
      '111111111111111111',
      '222222222222222222',
    ]);
  });
});
