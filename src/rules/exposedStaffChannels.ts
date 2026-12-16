import type { Rule } from '../types.js';
import { everyoneRole } from './util.js';
const WORDS =
  /(?:^|[^a-z0-9])(?:staff|mod(?:erator)?|admin(?:istrator)?|mod[-_ ]logs?|priv(?:ate)?|interno|internal|commands?|review|security|audit)(?:$|[^a-z0-9])/i;
const EXCLUDED = /(?:^|[^a-z0-9])(?:changelog|release[-_ ]notes|blog)(?:$|[^a-z0-9])/i;
export const exposedStaffChannels: Rule = {
  id: 'exposed-staff-channels',
  name: 'Canales internos accesibles con escritura pública',
  run(g) {
    const everyone = everyoneRole(g);
    const exposed = g.channels
      .filter(
        (channel) =>
          WORDS.test(channel.name + ' ' + (channel.parentName ?? '')) &&
          !EXCLUDED.test(channel.name + ' ' + (channel.parentName ?? '')),
      )
      .filter((channel) => {
        const overwrite = channel.overwrites.find((item) => item.targetId === g.id);
        if (overwrite?.deny.includes('ViewChannel') || overwrite?.deny.includes('SendMessages'))
          return false;
        const visible =
          overwrite?.allow.includes('ViewChannel') ??
          everyone?.permissions.includes('ViewChannel') ??
          true;
        const writable = overwrite?.deny.includes('SendMessages')
          ? false
          : (overwrite?.allow.includes('SendMessages') ??
            everyone?.permissions.includes('SendMessages') ??
            false);
        return visible && writable;
      });
    return exposed.length
      ? [
          {
            rule: this.id,
            severity: 'warning',
            title: exposed.length + ' canal(es) internos visibles y editables por @everyone',
            detail: exposed.map((channel) => '#' + channel.name).join(', '),
            fixHint: 'Revisa los permisos de visualización y escritura de estos canales.',
          },
        ]
      : [
          {
            rule: this.id,
            severity: 'ok',
            title: 'No se detectan canales internos expuestos con escritura pública',
            detail: '',
          },
        ];
  },
};
