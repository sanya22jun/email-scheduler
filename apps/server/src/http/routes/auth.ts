import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { MeResponse } from '@app/shared';
import { unauthorized } from '../../lib/errors.js';
import { upsertGoogleUser, type GoogleAuth } from '../../modules/auth/google.js';
import { SESSION_COOKIE, type SessionService } from '../../modules/auth/session.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';

export const OAUTH_STATE_COOKIE = 'oauth_state';

export interface AuthRouterDeps {
  prisma: PrismaClient;
  google: GoogleAuth;
  sessions: SessionService;
  webAppUrl: string;
  stateTtlSeconds: number;
  secureCookies: boolean;
}

const sameString = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

export function authRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const stateCookie = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: deps.secureCookies,
    signed: true,
    path: '/api/auth/google',
  };
  const loginFailed = `${deps.webAppUrl}/login?error=oauth`;

  router.get('/auth/google', (_req, res) => {
    const state = randomBytes(32).toString('base64url');
    res.cookie(OAUTH_STATE_COOKIE, state, { ...stateCookie, maxAge: deps.stateTtlSeconds * 1000 });
    res.redirect(302, deps.google.authUrl(state));
  });

  router.get('/auth/google/callback', async (req, res) => {
    const { code, state, error } = req.query;
    const expected = (req.signedCookies as Record<string, string | false | undefined>)[
      OAUTH_STATE_COOKIE
    ];
    res.clearCookie(OAUTH_STATE_COOKIE, stateCookie);

    if (error || typeof code !== 'string' || typeof state !== 'string') {
      req.log.warn({ error }, 'google callback without code/state');
      return res.redirect(302, loginFailed);
    }
    if (typeof expected !== 'string' || !sameString(expected, state)) {
      req.log.warn('google callback state mismatch');
      return res.redirect(302, loginFailed);
    }

    try {
      const profile = await deps.google.exchangeCode(code);
      const user = await upsertGoogleUser(deps.prisma, profile);
      res.cookie(SESSION_COOKIE, await deps.sessions.sign(user.id), deps.sessions.cookieOptions());
      req.log.info({ userId: user.id }, 'user signed in');
      return res.redirect(302, `${deps.webAppUrl}/scheduled`);
    } catch (err) {
      req.log.warn({ err }, 'google sign-in failed');
      return res.redirect(302, loginFailed);
    }
  });

  router.get('/auth/me', requireAuth(deps.sessions), async (req, res) => {
    const user = await deps.prisma.user.findUnique({ where: { id: currentUser(req).id } });
    if (!user) {
      // Valid token for a user that no longer exists.
      res.clearCookie(SESSION_COOKIE, deps.sessions.clearCookieOptions());
      throw unauthorized();
    }
    const body: MeResponse = {
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
    };
    res.json(body);
  });

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, deps.sessions.clearCookieOptions());
    res.status(204).end();
  });

  return router;
}
