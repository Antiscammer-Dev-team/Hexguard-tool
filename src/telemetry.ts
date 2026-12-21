import * as Sentry from '@sentry/node';

const MESSAGE_FIELD = /^(?:content|cleanContent|messageContent|message_content)$/i;
const IDENTIFIER_FIELD = /(?:user|guild|channel|message|member|role)_?id|snowflake/i;
const TOKEN_PATTERN = /\b(?:mfa\.[\w-]{20,}|[\w-]{24,}\.[\w-]{6}\.[\w-]{20,})\b/g;
const SNOWFLAKE_PATTERN = /\b\d{17,20}\b/g;

let sentryInitialized = false;

export function scrubTelemetryText(value: string, discordToken?: string): string {
  let scrubbed = discordToken ? value.split(discordToken).join('[REDACTED_DISCORD_TOKEN]') : value;
  scrubbed = scrubbed.replace(TOKEN_PATTERN, '[REDACTED_DISCORD_TOKEN]');
  return scrubbed.replace(SNOWFLAKE_PATTERN, '[REDACTED_DISCORD_ID]');
}

function scrubValue(value: unknown, discordToken: string | undefined, key = ''): unknown {
  if (typeof value === 'string') {
    if (MESSAGE_FIELD.test(key)) return '[REDACTED_MESSAGE_CONTENT]';
    if (IDENTIFIER_FIELD.test(key)) return '[REDACTED_DISCORD_ID]';
    return scrubTelemetryText(value, discordToken);
  }
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 10_000_000_000_000_000 &&
    value <= 99_999_999_999_999_999
  ) {
    return '[REDACTED_DISCORD_ID]';
  }
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, discordToken));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        scrubValue(childValue, discordToken, childKey),
      ]),
    );
  }
  return value;
}

export function scrubTelemetryData<T>(value: T, discordToken?: string): T {
  return scrubValue(value, discordToken) as T;
}

export async function flushTelemetry(timeoutMs = 2_000): Promise<boolean | void> {
  if (!sentryInitialized) return;
  return Sentry.flush(timeoutMs);
}

export function initializeSentry(env: NodeJS.ProcessEnv = process.env): boolean {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return false;

  const discordToken = env.DISCORD_TOKEN;
  const gitCommit = env.RENDER_GIT_COMMIT || env.GIT_COMMIT;
  const client = Sentry.init({
    dsn,
    environment: env.NODE_ENV,
    release: gitCommit ? `hexguard-bot@${gitCommit}` : undefined,
    tracesSampleRate: 0.1,
    // Sentry 11 collects request, cookie and query data unless told otherwise.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      mcp: { inputs: false, outputs: false },
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: (event) => scrubTelemetryData(event, discordToken),
    // Performance traces carry API paths and database URLs with server and user IDs.
    beforeSendSpan: (span) => scrubTelemetryData(span, discordToken),
    beforeBreadcrumb: (breadcrumb) => scrubTelemetryData(breadcrumb, discordToken),
    integrations: (defaults) =>
      defaults.filter(
        (integration) =>
          integration.name !== 'OnUncaughtException' && integration.name !== 'OnUnhandledRejection',
      ),
  });
  // The trace name is also sent in the envelope header, which beforeSendSpan does not cover.
  client?.on('createDsc', (context) => {
    if (context.transaction)
      context.transaction = scrubTelemetryText(context.transaction, discordToken);
  });
  sentryInitialized = true;

  process.on('unhandledRejection', (reason: unknown) => {
    Sentry.captureException(reason);
    void Sentry.flush(2_000);
  });

  process.on('uncaughtException', (error: Error) => {
    Sentry.captureException(error);
  });

  return true;
}
