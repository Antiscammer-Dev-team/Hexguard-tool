import type { Rule } from '../types.js';
import { roleById, hasPerm } from './util.js';
export const botAdministrator: Rule = {
  id: 'bot-admin',
  name: 'Bots con Administrator',
  run(g) {
    const out = g.members
      .filter((m) => m.bot)
      .filter((m) => m.roleIds.some((id) => hasPerm(roleById(g, id), 'Administrator')))
      .map((m) => ({
        rule: this.id,
        severity: 'critical' as const,
        title: `${m.name} tiene Administrator`,
        detail:
          'Si se filtra su token, quien lo tenga puede borrar canales, roles y banear a todos.',
        fixHint: 'Quita Administrator a su rol y dale solo los permisos que use de verdad.',
      }));
    return out.length
      ? out
      : [{ rule: this.id, severity: 'ok', title: 'Ningún bot tiene Administrator', detail: '' }];
  },
};
