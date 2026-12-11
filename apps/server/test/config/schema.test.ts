import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../../src/config/schema.js';

const required = {
  SESSION_SECRET: 'x'.repeat(32),
  APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  GOOGLE_CLIENT_ID: 'gid',
  GOOGLE_CLIENT_SECRET: 'gsecret',
  SLACK_CLIENT_ID: 'sid',
  SLACK_CLIENT_SECRET: 'ssecret',
  SLACK_REDIRECT_URI: 'https://tunnel.example.com/api/integrations/slack/callback',
  BULL_BOARD_USER: 'admin',
  BULL_BOARD_PASS: 'password123',
};

function problemsFor(source: Record<string, string | undefined>): string[] {
  try {
    parseEnv(source);
  } catch (err) {
    if (err instanceof EnvValidationError) return err.problems;
    throw err;
  }
  throw new Error('expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('applies the defaults from plan §3', () => {
    const env = parseEnv(required);
    expect(env).toMatchObject({
      PORT: 4000,
      WEB_APP_URL: 'http://localhost:3000',
      ES_INDEX: 'emails_v1',
      WORKER_CONCURRENCY: 5,
      MIN_SEND_GAP_MS: 2000,
      MAX_EMAILS_PER_HOUR_PER_SENDER: 200,
      MAX_EMAILS_PER_HOUR_GLOBAL: 0,
      RATE_WINDOW_MS: 3_600_000,
      SEND_MAX_ATTEMPTS: 3,
      SENDERS_PER_USER: 2,
      SMTP_DRY_RUN: false,
      LOG_LEVEL: 'info',
    });
  });

  it('returns a frozen object', () => {
    expect(Object.isFrozen(parseEnv(required))).toBe(true);
  });

  it('coerces numbers and booleans from strings', () => {
    const env = parseEnv({
      ...required,
      PORT: '5000',
      SMTP_DRY_RUN: 'true',
      RATE_WINDOW_MS: '120000',
    });
    expect(env.PORT).toBe(5000);
    expect(env.SMTP_DRY_RUN).toBe(true);
    expect(env.RATE_WINDOW_MS).toBe(120000);
  });

  it('treats blank values as unset so defaults still apply', () => {
    expect(parseEnv({ ...required, PORT: '', LOG_LEVEL: '  ' }).PORT).toBe(4000);
  });

  it('reports a missing required var by name', () => {
    const { SESSION_SECRET: _omit, ...rest } = required;
    expect(problemsFor(rest)).toEqual(['SESSION_SECRET: is required but missing']);
  });

  it('reports a blank required var as missing', () => {
    expect(problemsFor({ ...required, GOOGLE_CLIENT_ID: '' })).toEqual([
      'GOOGLE_CLIENT_ID: is required but missing',
    ]);
  });

  it('lists every problem, one per variable', () => {
    const problems = problemsFor({
      ...required,
      SESSION_SECRET: 'short',
      APP_ENCRYPTION_KEY: randomBytes(16).toString('base64'),
      PORT: 'abc',
      SMTP_DRY_RUN: 'yes',
      SLACK_REDIRECT_URI: 'http://localhost:3000/cb',
    });
    expect(problems).toHaveLength(5);
    expect(problems.join('\n')).toMatch(/SESSION_SECRET: must be at least 32 characters/);
    expect(problems.join('\n')).toMatch(/APP_ENCRYPTION_KEY: must be 32 random bytes/);
    expect(problems.join('\n')).toMatch(/PORT: must be a number/);
    expect(problems.join('\n')).toMatch(/SMTP_DRY_RUN: must be "true" or "false"/);
    expect(problems.join('\n')).toMatch(/SLACK_REDIRECT_URI: must be an https:\/\/ URL/);
  });

  it('formats the error message with one line per problem', () => {
    const { SESSION_SECRET: _a, BULL_BOARD_PASS: _b, ...rest } = required;
    try {
      parseEnv(rest);
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toBe(
        'Invalid environment configuration:\n' +
          '  - SESSION_SECRET: is required but missing\n' +
          '  - BULL_BOARD_PASS: is required but missing',
      );
    }
  });
});
