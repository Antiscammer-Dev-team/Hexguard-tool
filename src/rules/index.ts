import type { Rule, AuditCategory } from '../types.js';
import { botBloat } from './botBloat.js';
import { offlineBots } from './offlineBots.js';
import { verificationLevel } from './verificationLevel.js';
import { configurationCoverage } from './configurationCoverage.js';
import { toxicPermissionCombos } from './toxicPermissionCombos.js';
export const RULES: Rule[] = [
  botBloat,
  offlineBots,
  verificationLevel,
  configurationCoverage,
  toxicPermissionCombos,
];
export const CATEGORY_BY_RULE: Record<string, AuditCategory> = {
  'bot-admin': 'bots',
  'bot-role-above-admin': 'roles',
  'bot-bloat': 'bots',
  'offline-bots': 'bots',
  'verification-level': 'settings',
  'toxic-permission-combos': 'roles',
};
