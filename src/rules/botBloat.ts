import type { Rule, Finding } from '../types.js';
export const BOT_PURPOSES: Record<string, string[]> = {
  'moderación/automod': ['dyno', 'carl-bot', 'mee6', 'wick', 'probot', 'yagpdb'],
  niveles: ['mee6', 'arcane', 'amari', 'carl-bot'],
  tickets: ['ticket tool', 'tickety', 'helper.gg'],
  'verificación Roblox': ['bloxlink', 'rover'],
  música: ['rythm', 'jockie music', 'hydra'],
};
export const botBloat: Rule = {
  id: 'bot-bloat',
  name: 'Demasiados bots / bots que hacen lo mismo',
  run(g) {
    const out: Finding[] = [];
    const bots = g.members.filter((m) => m.bot && m.id !== g.auditBotId);
    const humans = g.members.filter((m) => !m.bot).length;
    if (bots.length > humans && bots.length >= 5)
      out.push({
        rule: this.id,
        severity: 'warning',
        title: `${bots.length} bots para ${humans} humanos`,
        detail: 'Cada bot es una cuenta más con permisos y un token que se puede filtrar.',
        fixHint: 'Expulsa los bots que no uses en el último mes.',
      });
    for (const [purpose, names] of Object.entries(BOT_PURPOSES)) {
      const found = bots.filter((b) => names.includes(b.name.toLowerCase()));
      if (found.length >= 2)
        out.push({
          rule: this.id,
          severity: 'warning',
          title: `${found.length} bots de ${purpose}`,
          detail: found.map((b) => b.name).join(', '),
          fixHint: 'Quédate con uno y desactiva esas funciones en los demás.',
        });
    }
    return out.length
      ? out
      : [{ rule: this.id, severity: 'ok', title: 'Número de bots razonable', detail: '' }];
  },
};
