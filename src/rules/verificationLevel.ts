import type { Rule } from '../types.js';
const NAMES = ['ninguna', 'baja', 'media', 'alta', 'muy alta'];
export const verificationLevel: Rule = {
  id: 'verification-level',
  name: 'Nivel de verificación',
  run(g) {
    return g.verificationLevel <= 1
      ? [
          {
            rule: this.id,
            severity: 'warning',
            title: `Verificación ${NAMES[g.verificationLevel]}`,
            detail: 'Cuentas recién creadas pueden escribir nada más entrar (raids, spam).',
            fixHint: 'Ajustes > Seguridad: sube a Media (cuenta de más de 5 minutos) o Alta.',
          },
        ]
      : [
          {
            rule: this.id,
            severity: 'ok',
            title: `Verificación ${NAMES[g.verificationLevel]}`,
            detail: '',
          },
        ];
  },
};
