import { describe, expect, it } from 'vitest';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import {
  buildQuestionnaireProfile,
  buildQuestionnaireTarget,
  buildQuestionnaireTodos,
  SERVER_TYPES,
  type QuestionnaireAnswers,
} from '../src/setup-questionnaire.js';
import type { SecurityPresetSnapshot } from '../src/security-presets.js';

const base = (): SecurityPresetSnapshot => ({
  antiNuke: { ...DEFAULT_ANTINUKE_SETTINGS },
  raid: { ...DEFAULT_RAID_SETTINGS },
});
const ans = (over: Partial<QuestionnaireAnswers> = {}): QuestionnaireAnswers => ({
  type: 'gaming',
  size: 'medium',
  strictness: 'balanced',
  needs: [],
  ...over,
});

describe('/setup questionnaire', () => {
  it('maps types to distinct presets', () => {
    const profiles = SERVER_TYPES.map((type) =>
      JSON.stringify(buildQuestionnaireProfile(ans({ type }))),
    );
    expect(new Set(profiles).size).toBe(SERVER_TYPES.length);
  });

  it('NSFW is strict on new accounts', () => {
    const { target } = buildQuestionnaireTarget(base(), 'c', ans({ type: 'nsfw' }));
    expect(target.raid.minAccountAgeDays).toBe(30);
    expect(target.raid.newAccountAction).toBe('timeout');
  });

  it('strict turns on auto-lockdown and lowers anti-nuke thresholds', () => {
    const { target } = buildQuestionnaireTarget(base(), 'c', ans({ strictness: 'strict' }));
    expect(target.raid.autoLockdown).toBe(true);
    expect(target.antiNuke.channelDeleteThreshold).toBe(2);
  });

  it('never weakens stronger existing settings', () => {
    const strong = base();
    strong.raid.joinThreshold = 3;
    strong.raid.minAccountAgeDays = 60;
    strong.raid.newAccountAction = 'timeout';
    strong.raid.autoLockdown = true;
    strong.antiNuke.actionsEnabled = true;
    strong.antiNuke.dryRun = false;
    strong.antiNuke.responseAction = 'ban';
    const { target } = buildQuestionnaireTarget(
      strong,
      'c',
      ans({ type: 'creator', strictness: 'relaxed', needs: ['announcement-spikes'] }),
    );
    expect(target.raid.joinThreshold).toBe(3);
    expect(target.raid.minAccountAgeDays).toBe(60);
    expect(target.raid.newAccountAction).toBe('timeout');
    expect(target.raid.autoLockdown).toBe(true);
    expect(target.antiNuke.responseAction).toBe('ban');
  });

  it('is idempotent', () => {
    const first = buildQuestionnaireTarget(base(), 'c', ans({ strictness: 'strict' })).target;
    const second = buildQuestionnaireTarget(first, 'c', ans({ strictness: 'strict' })).target;
    expect(second).toEqual(first);
  });

  it('lists manual to-dos for the chosen needs', () => {
    const todos = buildQuestionnaireTodos(
      ans({ needs: ['verification', 'bots', 'announcement-spikes'] }),
      false,
    );
    expect(todos.join('\n')).toContain('/joingate on');
    expect(todos.join('\n')).toContain('/botscreening on');
    expect(todos.join('\n')).toContain('/raidmode announce');
  });
});
