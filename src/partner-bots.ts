export const PARTNER_BOTS: ReadonlyArray<{
  id: string;
  name: string;
  since: string;
  url?: string;
}> = [{ id: '1345943818633085040', name: 'AntiScammer', since: '2026-12-20' }];

export function isPartnerBot(id: string): boolean {
  return PARTNER_BOTS.some((partner) => partner.id === id);
}

export function getPartnerBot(id: string) {
  return PARTNER_BOTS.find((partner) => partner.id === id) ?? null;
}
