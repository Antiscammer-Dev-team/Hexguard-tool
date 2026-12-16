const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const ALLOWED_TURNSTILE_HOSTNAMES = new Set(['hexdrifter0.github.io', 'hexguard.pages.dev']);

export function isAllowedTurnstileHostname(hostname: unknown): hostname is string {
  if (typeof hostname !== 'string') return false;
  if (ALLOWED_TURNSTILE_HOSTNAMES.has(hostname)) return true;
  return process.env.NODE_ENV !== 'production' && hostname === 'localhost';
}

export async function verifyTurnstileToken(
  token: string,
  secret: string,
  remoteIp?: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!token.trim() || token.length > 2048 || !secret.trim()) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set('remoteip', remoteIp);
  try {
    const response = await fetcher(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean; hostname?: string };
    return result.success === true && isAllowedTurnstileHostname(result.hostname);
  } catch {
    return false;
  }
}
