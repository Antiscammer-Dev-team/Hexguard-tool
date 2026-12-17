/** Cloudflare Workers AI client for the optional DM assistant (free daily allowance only). */
export const WORKERS_AI_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';
/** ~10,000 free neurons/day; a typical plan request costs roughly 40–60 neurons, so stay well below. */
export const DEFAULT_GLOBAL_DAILY_LIMIT = 150;

export class QuotaExceededError extends Error {}

export class DailyBudget {
  private day = '';
  private used = 0;
  constructor(private readonly limit: number) {}
  private today(now: number) {
    return new Date(now).toISOString().slice(0, 10);
  }
  /** Reserves one request for today (UTC); false when the shared free budget is used up. */
  tryConsume(now = Date.now()): boolean {
    const day = this.today(now);
    if (day !== this.day) {
      this.day = day;
      this.used = 0;
    }
    if (this.used >= this.limit) return false;
    this.used += 1;
    return true;
  }
  exhaust(now = Date.now()) {
    this.day = this.today(now);
    this.used = this.limit;
  }
}

export const globalAiBudget = new DailyBudget(
  Number(process.env.DM_AI_GLOBAL_DAILY_LIMIT) > 0
    ? Number(process.env.DM_AI_GLOBAL_DAILY_LIMIT)
    : DEFAULT_GLOBAL_DAILY_LIMIT,
);

export async function runWorkersAi(
  prompt: string,
  options: {
    accountId?: string;
    token?: string;
    fetchImpl?: typeof fetch;
    budget?: DailyBudget;
  } = {},
): Promise<string> {
  const accountId = options.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = options.token ?? process.env.CLOUDFLARE_AI_TOKEN;
  if (!accountId || !token)
    throw new Error(
      'The assistant is not configured yet: CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_AI_TOKEN are missing.',
    );
  const budget = options.budget ?? globalAiBudget;
  if (!budget.tryConsume())
    throw new QuotaExceededError(
      'The free AI allowance for today is used up. Please try again tomorrow (UTC).',
    );
  const response = await (options.fetchImpl ?? fetch)(
    'https://api.cloudflare.com/client/v4/accounts/' +
      encodeURIComponent(accountId) +
      '/ai/run/' +
      WORKERS_AI_MODEL,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 400,
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (response.status === 429) {
    budget.exhaust();
    throw new QuotaExceededError(
      'The free AI allowance for today is used up. Please try again tomorrow (UTC).',
    );
  }
  if (!response.ok)
    throw new Error('AI request failed (' + response.status + '). Try again later.');
  const payload = (await response.json()) as {
    success?: boolean;
    result?: { response?: unknown };
    errors?: Array<{ code?: number }>;
  };
  if (payload.errors?.some((e) => e.code === 4006)) {
    budget.exhaust();
    throw new QuotaExceededError(
      'The free AI allowance for today is used up. Please try again tomorrow (UTC).',
    );
  }
  const out = payload.result?.response;
  return typeof out === 'string' ? out : JSON.stringify(out ?? '');
}

/** Extracts the first JSON object from model text (models sometimes wrap it in prose or fences). */
export function extractJsonObject(raw: string): unknown {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no json');
  return JSON.parse(raw.slice(start, end + 1));
}
