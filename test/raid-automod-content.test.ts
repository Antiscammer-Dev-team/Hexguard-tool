import { describe, expect, it } from 'vitest';
import { isRaidAutoModContentMatch } from '../src/raid-automod.js';

describe('Raid AutoMod content patterns', () => {
  it('matches invite links except allow-listed server invites', () => {
    expect(isRaidAutoModContentMatch('Join https://discord.gg/other')).toBe(true);
    expect(isRaidAutoModContentMatch('Join https://discord.gg/ours', ['ours'])).toBe(false);
  });
  it('matches phishing-style URLs but not ordinary text', () => {
    expect(isRaidAutoModContentMatch('https://discord-nitro.example/free')).toBe(true);
    expect(isRaidAutoModContentMatch('hello everyone')).toBe(false);
  });
});
