import type { CookieOptions } from 'express';
import { SignJWT, jwtVerify } from 'jose';

export const SESSION_COOKIE = 'sid';

const ISSUER = 'email-scheduler';
const AUDIENCE = 'session';

export interface SessionOptions {
  secret: string;
  ttlSeconds: number;
  secureCookies: boolean;
  /** Injectable clock for tests. */
  now?: () => Date;
}

export interface SessionService {
  /** Signs `{ sub: userId }` as an HS256 JWT that expires after `ttlSeconds`. */
  sign(userId: string): Promise<string>;
  /** Returns the user id, or null when the token is missing, expired, tampered or foreign. */
  verify(token: string | undefined): Promise<string | null>;
  cookieOptions(): CookieOptions;
  clearCookieOptions(): CookieOptions;
}

export function createSessionService(opts: SessionOptions): SessionService {
  const key = new TextEncoder().encode(opts.secret);
  const now = opts.now ?? (() => new Date());

  return {
    async sign(userId) {
      const iat = Math.floor(now().getTime() / 1000);
      return new SignJWT({})
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(iat)
        .setExpirationTime(iat + opts.ttlSeconds)
        .sign(key);
    },

    async verify(token) {
      if (!token) return null;
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
          currentDate: now(),
        });
        return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
      } catch {
        return null;
      }
    },

    cookieOptions() {
      return {
        httpOnly: true,
        sameSite: 'lax',
        secure: opts.secureCookies,
        path: '/',
        maxAge: opts.ttlSeconds * 1000,
      };
    },

    clearCookieOptions() {
      return { httpOnly: true, sameSite: 'lax', secure: opts.secureCookies, path: '/' };
    },
  };
}
