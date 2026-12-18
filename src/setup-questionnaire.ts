/**
 * /setup questionnaire: maps server type, size, strictness and needs to a tailored
 * protection target. The mapping is pure and only ever STRENGTHENS the current
 * settings: lower thresholds win, higher minimum account age wins, stronger
 * responses are never downgraded, and nothing already on is turned off.
 */
import type { SecurityPresetName, SecurityPresetSnapshot } from './security-presets.js';
import { buildQuickSetupTarget } from './quick-setup.js';

export const SERVER_TYPES = [
  'gaming',
  'roleplay',
  'community',
  'study',
  'creator',
  'art',
  'nsfw',
  'other',
] as const;
export type ServerType = (typeof SERVER_TYPES)[number];
export const SERVER_SIZES = ['small', 'medium', 'large', 'huge'] as const;
export type ServerSize = (typeof SERVER_SIZES)[number];
export const STRICTNESS = ['relaxed', 'balanced', 'strict'] as const;
export type Strictness = (typeof STRICTNESS)[number];
export const NEEDS = ['public-invites', 'verification', 'bots', 'announcement-spikes'] as const;
export type Need = (typeof NEEDS)[number];

export type QuestionnaireAnswers = {
  type: ServerType;
  size: ServerSize;
  strictness: Strictness;
  needs: Need[];
};

export const TYPE_LABELS: Record<ServerType, { en: string; es: string }> = {
  gaming: { en: 'Gaming', es: 'Gaming' },
  roleplay: { en: 'Roleplay', es: 'Roleplay' },
  community: { en: 'Community / Chat', es: 'Comunidad / Chat' },
  study: { en: 'Study / School', es: 'Estudio / Clase' },
  creator: { en: 'Creator / Streamer', es: 'Creador / Streamer' },
  art: { en: 'Art', es: 'Arte' },
  nsfw: { en: 'NSFW (age-gated)', es: 'NSFW (con edad mínima)' },
  other: { en: 'Other', es: 'Otro' },
};
export const SIZE_LABELS: Record<ServerSize, { en: string; es: string }> = {
  small: { en: 'Under 100 members', es: 'Menos de 100 miembros' },
  medium: { en: '100 – 1,000 members', es: '100 – 1.000 miembros' },
  large: { en: '1,000 – 10,000 members', es: '1.000 – 10.000 miembros' },
  huge: { en: 'Over 10,000 members', es: 'Más de 10.000 miembros' },
};
export const STRICTNESS_LABELS: Record<Strictness, { en: string; es: string }> = {
  relaxed: { en: 'Relaxed: alerts first, fewer false positives', es: 'Relajado: primero alertas' },
  balanced: { en: 'Balanced (recommended)', es: 'Equilibrado (recomendado)' },
  strict: {
    en: 'Strict: act early, auto-lockdown',
    es: 'Estricto: actuar pronto, bloqueo automático',
  },
};
export const NEED_LABELS: Record<Need, { en: string; es: string }> = {
  'public-invites': { en: 'Public invite links', es: 'Invitaciones públicas' },
  verification: { en: 'Member verification', es: 'Verificación de miembros' },
  bots: { en: 'We use other bots', es: 'Usamos otros bots' },
  'announcement-spikes': {
    en: 'Big join spikes after announcements',
    es: 'Picos de entradas tras anuncios',
  },
};

type Profile = {
  name: string;
  joinThreshold: number;
  minAccountAgeDays: number;
  newAccountTimeout: boolean;
  autoLockdown: boolean;
  antiNukeThresholdDelta: number;
};

const SIZE_JOIN: Record<ServerSize, number> = { small: 5, medium: 8, large: 12, huge: 20 };
const TYPE_AGE: Record<ServerType, number> = {
  gaming: 7,
  roleplay: 14,
  community: 7,
  study: 7,
  creator: 3,
  art: 7,
  nsfw: 30,
  other: 7,
};

export function buildQuestionnaireProfile(answers: QuestionnaireAnswers): Profile {
  let joinThreshold = SIZE_JOIN[answers.size];
  let minAccountAgeDays = TYPE_AGE[answers.type];
  let newAccountTimeout = answers.type === 'nsfw';
  let autoLockdown = false;
  let antiNukeThresholdDelta = 0;
  if (answers.type === 'creator' || answers.needs.includes('announcement-spikes')) {
    joinThreshold = Math.round(joinThreshold * 1.5);
  }
  if (answers.needs.includes('public-invites')) minAccountAgeDays = Math.max(minAccountAgeDays, 7);
  if (answers.strictness === 'strict') {
    newAccountTimeout = true;
    autoLockdown = true;
    antiNukeThresholdDelta = -1;
    joinThreshold = Math.max(3, joinThreshold - 2);
  } else if (answers.strictness === 'relaxed') {
    joinThreshold += 2;
    minAccountAgeDays = Math.max(1, Math.floor(minAccountAgeDays / 2));
  }
  const name =
    TYPE_LABELS[answers.type].en +
    ' · ' +
    answers.strictness[0]!.toUpperCase() +
    answers.strictness.slice(1);
  return {
    name,
    joinThreshold,
    minAccountAgeDays,
    newAccountTimeout,
    autoLockdown,
    antiNukeThresholdDelta,
  };
}

/** Builds the target on top of the quick-setup baseline. Never weakens `before`. */
export function buildQuestionnaireTarget(
  before: SecurityPresetSnapshot,
  logChannelId: string,
  answers: QuestionnaireAnswers,
): { target: SecurityPresetSnapshot; preset: SecurityPresetName; profile: Profile } {
  const profile = buildQuestionnaireProfile(answers);
  const base = buildQuickSetupTarget(before, logChannelId);
  const a = { ...base.target.antiNuke };
  const r = { ...base.target.raid };
  const lower = (current: number, wanted: number) => Math.max(2, Math.min(current, wanted));
  if (profile.antiNukeThresholdDelta) {
    // Strict: fixed targets (default minus one), so re-running is idempotent.
    a.channelDeleteThreshold = lower(a.channelDeleteThreshold, 2);
    a.roleDeleteThreshold = lower(a.roleDeleteThreshold, 2);
    a.banKickThreshold = lower(a.banKickThreshold, 4);
  }
  r.joinThreshold = lower(r.joinThreshold, profile.joinThreshold);
  r.minAccountAgeDays = Math.max(r.minAccountAgeDays, profile.minAccountAgeDays);
  if (profile.newAccountTimeout) r.newAccountAction = 'timeout';
  if (profile.autoLockdown) r.autoLockdown = true;
  return { target: { antiNuke: a, raid: r }, preset: base.preset, profile };
}

export function buildQuestionnaireTodos(answers: QuestionnaireAnswers, es: boolean): string[] {
  const t = (en: string, esText: string) => (es ? esText : en);
  const todos: string[] = [];
  if (answers.needs.includes('verification') || answers.type === 'nsfw')
    todos.push(
      t(
        'Turn on member verification: `/joingate on`.',
        'Activa la verificación de miembros: `/joingate on`.',
      ),
    );
  if (answers.type === 'nsfw')
    todos.push(
      t(
        'Mark NSFW channels as age-restricted in Discord channel settings.',
        'Marca los canales NSFW como restringidos por edad en los ajustes del canal.',
      ),
    );
  if (answers.needs.includes('bots'))
    todos.push(
      t(
        'Screen new bots before they get dangerous permissions: `/botscreening on`.',
        'Revisa los bots nuevos antes de darles permisos peligrosos: `/botscreening on`.',
      ),
    );
  if (answers.needs.includes('public-invites'))
    todos.push(
      t(
        'Block scam and invite spam with native AutoMod: `/automod-phishing preview`.',
        'Bloquea estafas y spam de invitaciones con AutoMod: `/automod-phishing preview`.',
      ),
    );
  if (answers.needs.includes('announcement-spikes') || answers.type === 'creator')
    todos.push(
      t(
        'Before a big announcement, run `/raidmode announce 2h`. Lookalike-name clusters are still caught.',
        'Antes de un anuncio grande, usa `/raidmode announce 2h`. Los grupos de nombres parecidos se siguen detectando.',
      ),
    );
  if (answers.size === 'large' || answers.size === 'huge' || answers.strictness === 'strict')
    todos.push(
      t(
        'Require 2FA for moderators (Server Settings → Safety Setup).',
        'Exige 2FA a los moderadores (Ajustes del servidor → Configuración de seguridad).',
      ),
    );
  todos.push(
    t(
      'Keep the Hexguard role above every role with dangerous permissions.',
      'Mantén el rol de Hexguard por encima de los roles con permisos peligrosos.',
    ),
  );
  return todos;
}
