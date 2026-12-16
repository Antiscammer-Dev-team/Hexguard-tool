import type { Rule } from '../types.js';
import { DANGEROUS, everyoneRole } from './util.js';
export const everyoneDangerous: Rule = {
  id: 'everyone-dangerous',
  name: '@everyone con permisos peligrosos',
  run(g) {
    const bad = DANGEROUS.filter((p) => everyoneRole(g)?.permissions.includes(p));
    return bad.length
      ? [
          {
            rule: this.id,
            severity: 'critical',
            title: `@everyone puede: ${bad.join(', ')}`,
            detail: 'Cualquier persona que entre al servidor tiene estos permisos.',
            fixHint: 'Ajustes > Roles > @everyone: desactiva estos permisos.',
          },
        ]
      : [
          {
            rule: this.id,
            severity: 'ok',
            title: '@everyone no tiene permisos peligrosos',
            detail: '',
          },
        ];
  },
};
