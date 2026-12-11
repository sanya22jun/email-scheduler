import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { SignJWT, jwtVerify } from 'jose';

/**
 * Slack OAuth v2 with the `incoming-webhook` scope (plan §9).
 *
 * The user is identified on the callback by a signed `state` JWT ({ userId, nonce }), not by
 * the session cookie: the callback arrives through the HTTPS tunnel host, where the localhost
 * session cookie isn't sent. The nonce is also stored in Redis and consumed on the callback,
 * so a state can be used only once.
 */

const ISSUER = 'email-scheduler';
const AUDIENCE = 'slack-oauth';
export const SLACK_AUTHORIZE_URL = 'https://slack.com/oauth/v2/authorize';
export const SLACK_API = 'https://slack.com/api';
export const SLACK_SCOPE = 'incoming-webhook';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SlackOAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  stateSecret: string;
  stateTtlSeconds: number;
  /** Single-use nonce store. */
  redis: Redis;
  /** Web API timeout (ms). */
  timeoutMs: number;
  fetch?: FetchLike;
  noncePrefix?: string;
}

export interface SlackGrant {
  accessToken: string;
  teamId: string;
  teamName: string;
  channelName: string;
  webhookUrl: string;
}

export class SlackOAuthError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'SlackOAuthError';
  }
}

interface OAuthAccessResponse {
  ok: boolean;
  error?: string;
  access_token?: string;
  team?: { id?: string; name?: string };
  incoming_webhook?: { channel?: string; url?: string };
}

export function createSlackOAuth(opts: SlackOAuthOptions) {
  const key = new TextEncoder().encode(opts.stateSecret);
  const doFetch: FetchLike = opts.fetch ?? ((input, init) => fetch(input, init));
  const nonceKey = (nonce: string) => `${opts.noncePrefix ?? 'slack:oauth:nonce'}:${nonce}`;

  async function slackApi<T>(method: string, body: URLSearchParams, token?: string): Promise<T> {
    const res = await doFetch(`${SLACK_API}/${method}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    if (!res.ok)
      throw new SlackOAuthError(`slack ${method}: HTTP ${res.status}`, `http_${res.status}`);
    return (await res.json()) as T;
  }

  return {
    /** Authorize URL for this user; registers a single-use nonce. */
    async authorizeUrl(userId: string): Promise<string> {
      const nonce = randomBytes(16).toString('base64url');
      await opts.redis.set(nonceKey(nonce), userId, 'EX', opts.stateTtlSeconds);
      const iat = Math.floor(Date.now() / 1000);
      const state = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(iat)
        .setExpirationTime(iat + opts.stateTtlSeconds)
        .sign(key);
      const url = new URL(SLACK_AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: opts.clientId,
        scope: SLACK_SCOPE,
        redirect_uri: opts.redirectUri,
        state,
      }).toString();
      return url.toString();
    },

    /** Verifies the state (signature, expiry, audience) and consumes its nonce. Returns userId. */
    async consumeState(state: string): Promise<string> {
      let userId: string;
      let nonce: unknown;
      try {
        const { payload } = await jwtVerify(state, key, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
        });
        userId = String(payload.sub ?? '');
        nonce = payload.nonce;
      } catch {
        throw new SlackOAuthError('invalid or expired state', 'bad_state');
      }
      if (!userId || typeof nonce !== 'string') {
        throw new SlackOAuthError('malformed state', 'bad_state');
      }
      const owner = await opts.redis.getdel(nonceKey(nonce));
      if (owner !== userId) throw new SlackOAuthError('state already used', 'state_reused');
      return userId;
    },

    /** oauth.v2.access: code → bot token + incoming webhook. */
    async exchangeCode(code: string): Promise<SlackGrant> {
      const res = await slackApi<OAuthAccessResponse>(
        'oauth.v2.access',
        new URLSearchParams({
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
          code,
          redirect_uri: opts.redirectUri,
        }),
      );
      const hook = res.incoming_webhook;
      if (!res.ok || !res.access_token || !hook?.url || !res.team?.id) {
        throw new SlackOAuthError(
          `oauth.v2.access failed: ${res.error ?? 'incomplete response'}`,
          res.error ?? 'incomplete',
        );
      }
      return {
        accessToken: res.access_token,
        teamId: res.team.id,
        teamName: res.team.name ?? res.team.id,
        channelName: hook.channel ?? '',
        webhookUrl: hook.url,
      };
    },

    /** auth.revoke, best effort: the caller ignores failures. */
    async revoke(token: string): Promise<void> {
      await slackApi<{ ok: boolean }>('auth.revoke', new URLSearchParams(), token);
    },
  };
}

export type SlackOAuth = ReturnType<typeof createSlackOAuth>;

/** Stores (or replaces) the user's integration with secrets encrypted at rest. */
export async function saveIntegration(
  prisma: PrismaClient,
  encrypt: (plain: string) => string,
  userId: string,
  grant: SlackGrant,
): Promise<void> {
  const data = {
    teamId: grant.teamId,
    teamName: grant.teamName,
    channelName: grant.channelName,
    webhookUrlEnc: encrypt(grant.webhookUrl),
    accessTokenEnc: encrypt(grant.accessToken),
    active: true,
    connectedAt: new Date(),
  };
  await prisma.slackIntegration.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
}
