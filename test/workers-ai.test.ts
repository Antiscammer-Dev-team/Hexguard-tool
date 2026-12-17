import { describe, expect, it, vi } from 'vitest';
import {
  DailyBudget,
  QuotaExceededError,
  WORKERS_AI_MODEL,
  extractJsonObject,
  runWorkersAi,
} from '../src/workers-ai.js';

const ok = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

describe('Workers AI client', () => {
  it('calls the account model endpoint with a bearer token', async () => {
    const fetchImpl = vi.fn(async () => ok({ success: true, result: { response: '{"a":1}' } }));
    const out = await runWorkersAi('hi', {
      accountId: 'acc',
      token: 't',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      budget: new DailyBudget(5),
    });
    expect(out).toBe('{"a":1}');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/ai/run/' + WORKERS_AI_MODEL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
  });

  it('stops before the shared daily budget is exceeded', async () => {
    const budget = new DailyBudget(1);
    const fetchImpl = vi.fn(async () => ok({ result: { response: 'x' } }));
    const opts = { accountId: 'a', token: 't', fetchImpl: fetchImpl as unknown as typeof fetch, budget };
    await runWorkersAi('1', opts);
    await expect(runWorkersAi('2', opts)).rejects.toBeInstanceOf(QuotaExceededError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('treats 429 as quota exhausted for the rest of the day', async () => {
    const budget = new DailyBudget(10);
    const fetchImpl = vi.fn(async () => ok({}, 429));
    const opts = { accountId: 'a', token: 't', fetchImpl: fetchImpl as unknown as typeof fetch, budget };
    await expect(runWorkersAi('1', opts)).rejects.toBeInstanceOf(QuotaExceededError);
    expect(budget.tryConsume()).toBe(false);
  });

  it('resets the budget on a new UTC day', () => {
    const budget = new DailyBudget(1);
    expect(budget.tryConsume(Date.UTC(2026, 0, 1, 10))).toBe(true);
    expect(budget.tryConsume(Date.UTC(2026, 0, 1, 11))).toBe(false);
    expect(budget.tryConsume(Date.UTC(2026, 0, 2, 0))).toBe(true);
  });

  it('extracts JSON wrapped in prose or code fences', () => {
    expect(extractJsonObject('```json\n{"actionIds":["x"]}\n```')).toEqual({ actionIds: ['x'] });
  });
});
