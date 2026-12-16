import type { Rule } from '../types.js';
export const offlineBots: Rule = {
  id: 'offline-bots',
  name: 'Bots offline',
  run(g) {
    if (!g.presencesAvailable) return [];
    const off = g.members.filter(
      (m) => m.bot && m.id !== g.auditBotId && (!m.status || m.status === 'offline'),
    );
    return off.length
      ? [
          {
            rule: this.id,
            severity: 'warning',
            title: `${off.length} bot(s) offline`,
            detail: off.map((b) => b.name).join(', '),
            fixHint:
              'Si está caído, arréglalo; si ya no lo usas, expúlsalo (sigue teniendo permisos).',
          },
        ]
      : [{ rule: this.id, severity: 'ok', title: 'Todos los bots están online', detail: '' }];
  },
};
