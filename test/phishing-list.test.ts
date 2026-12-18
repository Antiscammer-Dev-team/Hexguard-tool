import { describe, expect, it } from 'vitest';
import {
  isKnownPhishingDomain,
  refreshPhishingList,
  setPhishingDomains,
} from '../src/phishing-list.js';
import { analyzeUrl } from '../src/user-app.js';

describe('public phishing list', () => {
  it('matches listed domains and their subdomains only', () => {
    setPhishingDomains(['free-nitro.xyz', 'bad..', 'steamcommunlty.ru']);
    expect(isKnownPhishingDomain('free-nitro.xyz')).toBe(true);
    expect(isKnownPhishingDomain('login.free-nitro.xyz')).toBe(true);
    expect(isKnownPhishingDomain('nitro.xyz')).toBe(false);
    expect(isKnownPhishingDomain('discord.com')).toBe(false);
  });
  it('makes /check-link say dangerous for listed domains', () => {
    setPhishingDomains(['free-nitro.xyz']);
    expect(analyzeUrl('https://gift.free-nitro.xyz/claim').verdict).toBe('dangerous');
  });
  it('keeps working when the download fails', async () => {
    setPhishingDomains(['a-scam.xyz']);
    await refreshPhishingList((async () => new Response('nope', { status: 500 })) as typeof fetch);
    expect(isKnownPhishingDomain('a-scam.xyz')).toBe(true);
  });
});
