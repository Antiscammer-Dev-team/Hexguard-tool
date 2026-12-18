export const SECURITY_TACTICS = [
  'mass-delete',
  'mass-create',
  'mass-ban-kick',
  'permission-escalation',
  'webhook-abuse',
  'join-flood',
  'new-account-risk',
  'rogue-bot',
  'other',
] as const;

export type SecurityTactic = (typeof SECURITY_TACTICS)[number];

const TACTIC_COPY: Record<SecurityTactic, { en: string; es: string }> = {
  'mass-delete': { en: 'Mass deletion', es: 'Eliminación masiva' },
  'mass-create': { en: 'Mass creation', es: 'Creación masiva' },
  'mass-ban-kick': { en: 'Mass bans / kicks', es: 'Baneos / expulsiones masivos' },
  'permission-escalation': { en: 'Permission escalation', es: 'Escalada de permisos' },
  'webhook-abuse': { en: 'Webhook abuse', es: 'Abuso de webhooks' },
  'join-flood': { en: 'Join flood', es: 'Avalancha de entradas' },
  'new-account-risk': { en: 'New-account risk', es: 'Riesgo de cuenta reciente' },
  'rogue-bot': { en: 'Rogue bot', es: 'Bot no autorizado' },
  other: { en: 'Other security event', es: 'Otro evento de seguridad' },
};

export function getAntiNukeTactic(eventKind: string): SecurityTactic {
  switch (eventKind) {
    case 'channel-delete':
    case 'role-delete':
      return 'mass-delete';
    case 'channel-update':
      return 'other';
    case 'channel-create':
    case 'role-create':
      return 'mass-create';
    case 'ban-kick':
      return 'mass-ban-kick';
    case 'administrator-grant':
    case 'dangerous-permission-grant':
      return 'permission-escalation';
    case 'webhook-create':
      return 'webhook-abuse';
    case 'bot-add':
      return 'rogue-bot';
    default:
      return 'other';
  }
}

export function getRaidTactic(eventType: string): SecurityTactic {
  switch (eventType) {
    case 'raid.join_burst':
      return 'join-flood';
    case 'raid.new_account':
      return 'new-account-risk';
    default:
      return 'other';
  }
}

export function formatSecurityTactic(tactic: SecurityTactic, locale: 'en' | 'es'): string {
  return TACTIC_COPY[tactic][locale] + ' (' + tactic + ')';
}

export const BOT_SCREENING_TACTIC: SecurityTactic = 'rogue-bot';
