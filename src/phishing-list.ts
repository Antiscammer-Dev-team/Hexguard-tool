/**
 * Known phishing/scam domains from a free public list:
 * nikolaischunk/discord-phishing-links (MIT, see THIRD_PARTY_NOTICES.md).
 * Fetched at runtime and refreshed daily; nothing is bundled. If the download fails,
 * the heuristic checks keep working and this list simply reports no match.
 */
export const PHISHING_LIST_URL =
  'https://raw.githubusercontent.com/nikolaischunk/discord-phishing-links/main/domain-list.json';
const REFRESH_MS = 24 * 60 * 60 * 1000;
const MAX_DOMAINS = 100_000;

let domains = new Set<string>();
let loadedAt: number | null = null;

export function setPhishingDomains(list: readonly string[], now = Date.now()) {
  domains = new Set(
    list
      .slice(0, MAX_DOMAINS)
      .map((d) => d.trim().toLowerCase().replace(/\.$/, ''))
      .filter((d) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(d)),
  );
  loadedAt = now;
}

/** Matches the host itself or any parent domain (login.evil.xyz → evil.xyz). */
export function isKnownPhishingDomain(host: string): boolean {
  if (!domains.size) return false;
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < parts.length - 1; i++) if (domains.has(parts.slice(i).join('.'))) return true;
  return false;
}

export function phishingListStatus() {
  return { domains: domains.size, loadedAt };
}

export async function refreshPhishingList(fetchImpl: typeof fetch = fetch) {
  try {
    const response = await fetchImpl(PHISHING_LIST_URL, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const body = (await response.json()) as { domains?: unknown };
    if (!Array.isArray(body.domains)) throw new Error('unexpected format');
    setPhishingDomains(body.domains.filter((d): d is string => typeof d === 'string'));
    console.log('Phishing list loaded: ' + domains.size + ' domains');
  } catch (error) {
    console.warn('Phishing list refresh failed (heuristics still active):', error);
  }
}

export function startPhishingListRefresh() {
  void refreshPhishingList();
  setInterval(() => void refreshPhishingList(), REFRESH_MS).unref();
}
