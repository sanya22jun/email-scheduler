import { z } from 'zod';

/**
 * Pure env schema + parser (no side effects) so it can be unit-tested.
 * `config/env.ts` loads the .env file, calls `parseEnv` and exports the frozen result.
 */

// An empty value in .env (`FOO=`) means "not set": defaults apply, required vars report missing.
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/** Required variable: blank or absent → "is required but missing". */
const required = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(blankToUndefined, schema);
/** Optional variable with a default: blank or absent → default. */
const withDefault = <T extends z.ZodTypeAny>(schema: T, value: z.input<T>) =>
  z.preprocess(blankToUndefined, schema.default(value));

const str = () => z.string({ required_error: 'is required' });
const url = () => str().url('must be a valid URL');
const int = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce
    .number({ invalid_type_error: 'must be a number' })
    .int('must be an integer')
    .min(min, `must be >= ${min}`)
    .max(max, `must be <= ${max}`);
const bool = () =>
  z
    .enum(['true', 'false'], { message: 'must be "true" or "false"' })
    .transform((v) => v === 'true');

export const envSchema = z.object({
  NODE_ENV: withDefault(z.enum(['development', 'test', 'production']), 'development'),
  PORT: withDefault(int(1, 65535), 4000),
  WEB_APP_URL: withDefault(url(), 'http://localhost:3000'),
  LOG_LEVEL: withDefault(
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),
    'info',
  ),

  DATABASE_URL: withDefault(url(), 'postgres://app:app@127.0.0.1:5432/scheduler'),
  REDIS_URL: withDefault(url(), 'redis://localhost:6379'),
  ELASTICSEARCH_URL: withDefault(url(), 'http://localhost:9200'),
  ES_INDEX: withDefault(
    str().regex(/^[a-z0-9][a-z0-9_-]*$/, 'must be a lowercase index name'),
    'emails_v1',
  ),

  SESSION_SECRET: required(str().min(32, 'must be at least 32 characters')),
  APP_ENCRYPTION_KEY: required(
    str().refine(
      (v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32,
      'must be 32 random bytes, base64-encoded',
    ),
  ),

  GOOGLE_CLIENT_ID: required(str()),
  GOOGLE_CLIENT_SECRET: required(str()),
  GOOGLE_REDIRECT_URI: withDefault(url(), 'http://localhost:3000/api/auth/google/callback'),

  SLACK_CLIENT_ID: required(str()),
  SLACK_CLIENT_SECRET: required(str()),
  SLACK_REDIRECT_URI: required(
    url().startsWith('https://', 'must be an https:// URL (Slack rejects http redirects)'),
  ),

  WORKER_CONCURRENCY: withDefault(int(1, 1000), 5),
  MIN_SEND_GAP_MS: withDefault(int(0), 2000),
  MAX_EMAILS_PER_HOUR_PER_SENDER: withDefault(int(1), 200),
  MAX_EMAILS_PER_HOUR_GLOBAL: withDefault(int(0), 0),
  RATE_WINDOW_MS: withDefault(int(1000), 3_600_000),
  SEND_MAX_ATTEMPTS: withDefault(int(1, 50), 3),
  SENDERS_PER_USER: withDefault(int(1, 20), 2),
  SMTP_DRY_RUN: withDefault(bool(), 'false'),

  BULL_BOARD_USER: required(str()),
  BULL_BOARD_PASS: required(str().min(8, 'must be at least 8 characters')),

  // Operational limits (plan §0 rule 5: no hardcoded limits).
  HTTP_JSON_LIMIT: withDefault(
    str().regex(/^\d+(b|kb|mb)$/i, 'must look like 512kb or 1mb'),
    '1mb',
  ),
  HEALTHCHECK_TIMEOUT_MS: withDefault(int(100, 60_000), 2000),
  SHUTDOWN_TIMEOUT_MS: withDefault(int(1000, 300_000), 15_000),
  SESSION_TTL_SECONDS: withDefault(int(60), 7 * 24 * 3600),
  OAUTH_STATE_TTL_SECONDS: withDefault(int(60, 3600), 600),
  PROVISION_TIMEOUT_MS: withDefault(int(1000, 300_000), 30_000),
  SMTP_POOL_MAX_CONNECTIONS: withDefault(int(1, 50), 2),

  // Queue retry/backoff policy (plan §5 values as defaults).
  SEND_BACKOFF_MS: withDefault(int(0), 30_000),
  SLACK_NOTIFY_ATTEMPTS: withDefault(int(1, 50), 5),
  SLACK_NOTIFY_BACKOFF_MS: withDefault(int(0), 10_000),
  INDEX_ATTEMPTS: withDefault(int(1, 50), 8),
  INDEX_BACKOFF_MS: withDefault(int(0), 5000),
  INDEX_DEBOUNCE_MS: withDefault(int(0, 60_000), 1000),
  RECONCILE_LOCK_MS: withDefault(int(1000, 3_600_000), 60_000),
  ES_REQUEST_TIMEOUT_MS: withDefault(int(100, 120_000), 5000),
  INDEX_CONCURRENCY: withDefault(int(1, 100), 5),
  INDEX_BULK_SIZE: withDefault(int(1, 10_000), 500),
  SLACK_API_TIMEOUT_MS: withDefault(int(100, 120_000), 5000),
  SLACK_NOTIFY_CONCURRENCY: withDefault(int(1, 100), 2),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/** Validates a raw env object. Throws EnvValidationError listing every bad variable, one per line. */
export function parseEnv(source: Record<string, string | undefined>): Readonly<Env> {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join('.') || '(root)';
      const missing = issue.code === 'invalid_type' && issue.received === 'undefined';
      return `${name}: ${missing ? 'is required but missing' : issue.message}`;
    });
    throw new EnvValidationError(problems);
  }
  return Object.freeze(result.data);
}
