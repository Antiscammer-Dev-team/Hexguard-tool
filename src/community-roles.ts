export const EARLY_SUPPORTER_CAP = 1500;

export function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function shouldRemoveBetaTesterRole(currentRoleCount: number, cap: number): boolean {
  return currentRoleCount > cap;
}

export async function claimEarlySupporterSlot(
  userId: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const base = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !serviceKey) {
    throw new Error('Early Supporter requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  }

  const endpoint =
    (base.endsWith('/') ? base.slice(0, -1) : base) + '/rest/v1/rpc/claim_early_supporter_slot';
  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_user_id: userId }),
  });
  if (!response.ok) {
    throw new Error(
      'Early Supporter slot claim failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 300),
    );
  }
  const result: unknown = await response.json();
  if (typeof result !== 'boolean') {
    throw new Error('Early Supporter slot claim returned an unexpected response.');
  }
  return result;
}
