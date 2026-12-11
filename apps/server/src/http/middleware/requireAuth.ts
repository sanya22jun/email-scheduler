import type { Request, RequestHandler } from 'express';
import { unauthorized } from '../../lib/errors.js';
import { SESSION_COOKIE, type SessionService } from '../../modules/auth/session.js';
import type { AuthUser } from '../../types/express.js';

/**
 * Verifies the `sid` cookie and attaches `req.user`; 401 otherwise. A cookie that fails
 * verification (expired, tampered, old secret) is cleared: the web middleware only checks that
 * the cookie exists, so leaving it would bounce /login → /scheduled → /login forever.
 */
export function requireAuth(sessions: SessionService): RequestHandler {
  return async (req, res, next) => {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const token = cookies?.[SESSION_COOKIE];
    const userId = await sessions.verify(token);
    if (!userId) {
      if (token !== undefined) res.clearCookie(SESSION_COOKIE, sessions.clearCookieOptions());
      return next(unauthorized());
    }
    req.user = { id: userId };
    next();
  };
}

/** The authenticated user in a handler behind requireAuth. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
