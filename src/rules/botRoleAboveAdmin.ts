import type { Rule } from '../types.js';
import { topHumanAdminRole } from './util.js';
export const botRoleAboveAdmin: Rule = {
  id: 'bot-role-above-admin',
  name: 'Roles de bot por encima del staff',
  run(g) {
    const admin = topHumanAdminRole(g);
    if (!admin) return [];
    const above = g.roles.filter((r) => r.managed && !!r.botId && r.position > admin.position);
    return above.length
      ? above.map((r) => ({
          rule: this.id,
          severity: 'critical' as const,
          title: `El rol ${r.name} está por encima de ${admin.name}`,
          detail:
            'Un bot puede gestionar o quitar roles de quien esté por debajo, incluido tu staff.',
          fixHint: `En Ajustes > Roles, arrastra ${r.name} por debajo de ${admin.name}.`,
        }))
      : [
          {
            rule: this.id,
            severity: 'ok',
            title: 'Los roles de bot están por debajo del staff',
            detail: '',
          },
        ];
  },
};
