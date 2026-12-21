export const COUNTER_BASELINE_WINDOW_DAYS = 30;
export const COUNTER_BASELINE_MINIMUM_BUCKETS = 20;
export const COUNTER_BASELINE_BUCKET_SECONDS = 60;

export type CounterBaselineEventKind =
  | 'channel-delete'
  | 'channel-create'
  | 'role-delete'
  | 'role-create'
  | 'ban-kick';
export type CounterBaselineRow = {
  event_kind: string;
  sample_buckets: number;
  average_events_per_minute: number;
  stddev_events_per_minute: number;
};
export type CounterBaselineSuggestion = {
  eventKind: CounterBaselineEventKind;
  sampleBuckets: number;
  averageEventsPerMinute: number;
  suggestedThreshold: number;
};

const THRESHOLD_EVENT_KINDS = new Set<CounterBaselineEventKind>([
  'channel-delete',
  'channel-create',
  'role-delete',
  'role-create',
  'ban-kick',
]);
let missingSchemaWarningShown = false,
  lastSampleFailureWarningAt = 0;

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key)
    throw new Error('Supabase service-role configuration is required for counter baselines.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      'Counter baseline storage request failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 400),
    );
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

function isMissingSchemaError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return ['(404)', 'PGRST205', '42P01', 'schema cache'].some((marker) => message.includes(marker));
}
function warnMissingSchemaOnce(error: unknown) {
  if (missingSchemaWarningShown) return;
  missingSchemaWarningShown = true;
  console.warn(
    'Anti-nuke counter baseline migration is not installed; suggestions remain unavailable:',
    error,
  );
}
export function getSuggestedCounterThreshold(
  averageEventsPerMinute: number,
  stddevEventsPerMinute: number,
  windowSeconds: number,
): number {
  const windowFactor = Math.max(1 / 60, windowSeconds / COUNTER_BASELINE_BUCKET_SECONDS);
  const projectedAverage = averageEventsPerMinute * windowFactor;
  const projectedDeviation = Math.max(0, stddevEventsPerMinute) * Math.sqrt(windowFactor);
  return Math.max(2, Math.min(100, Math.ceil(projectedAverage + 2 * projectedDeviation)));
}

export async function recordCounterBaselineEvent(
  guildId: string,
  eventKind: string,
  now = Date.now(),
): Promise<boolean> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  const bucketMs = COUNTER_BASELINE_BUCKET_SECONDS * 1000;
  const bucketStart = new Date(Math.floor(now / bucketMs) * bucketMs).toISOString();
  try {
    await db('rpc/record_antinuke_counter_sample', {
      method: 'POST',
      body: JSON.stringify({
        p_guild_id: guildId,
        p_event_kind: eventKind,
        p_bucket_start: bucketStart,
      }),
    });
    return true;
  } catch (error) {
    if (isMissingSchemaError(error)) {
      warnMissingSchemaOnce(error);
      return false;
    }
    if (Date.now() - lastSampleFailureWarningAt > 60_000) {
      lastSampleFailureWarningAt = Date.now();
      console.warn('Anti-nuke counter baseline sample could not be recorded:', error);
    }
    return false;
  }
}

export async function getCounterBaselineSuggestions(
  guildId: string,
  windowSeconds = 60,
  now = Date.now(),
): Promise<CounterBaselineSuggestion[]> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const windowMs = COUNTER_BASELINE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const since = new Date(now - windowMs).toISOString();
  try {
    const rows = (await db('rpc/get_antinuke_counter_baselines', {
      method: 'POST',
      body: JSON.stringify({ p_guild_id: guildId, p_since: since }),
    })) as CounterBaselineRow[];
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const eventKind = row.event_kind as CounterBaselineEventKind;
      if (!THRESHOLD_EVENT_KINDS.has(eventKind)) return [];
      const sampleBuckets = Number(row.sample_buckets);
      if (sampleBuckets < COUNTER_BASELINE_MINIMUM_BUCKETS) return [];
      const average = Number(row.average_events_per_minute);
      const deviation = Number(row.stddev_events_per_minute);
      if (
        !Number.isFinite(average) ||
        average < 0 ||
        !Number.isFinite(deviation) ||
        deviation < 0
      ) {
        return [];
      }
      return [
        {
          eventKind,
          sampleBuckets,
          averageEventsPerMinute: Number(average.toFixed(2)),
          suggestedThreshold: getSuggestedCounterThreshold(average, deviation, windowSeconds),
        },
      ];
    });
  } catch (error) {
    if (isMissingSchemaError(error)) warnMissingSchemaOnce(error);
    else console.warn('Anti-nuke counter baseline suggestions could not be loaded:', error);
    return [];
  }
}

export async function deleteExpiredCounterBaselineSamples(now = new Date()): Promise<void> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const retentionMs = COUNTER_BASELINE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - retentionMs).toISOString();
  try {
    await db('antinuke_counter_samples?bucket_start=lt.' + encodeURIComponent(cutoff), {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }
}
