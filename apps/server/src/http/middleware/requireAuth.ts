import type { Request, RequestHandler } from 'express';
import { unauthorized } from '../../lib/errors.js';
import { SESSION_COOKIE, type SessionService } from '../../modules/auth/session.js';
import type { AuthUser } from '../../types/express.js';

/** Verifies the `sid` cookie and attaches `req.user`; 401 otherwise. */
export function requireAuth(sessions: SessionService): RequestHandler {
  return async (req, _res, next) => {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const userId = await sessions.verify(cookies?.[SESSION_COOKIE]);
    if (!userId) return next(unauthorized());
    req.user = { id: userId };
    next();
  };
}

/** The authenticated user in a handler behind requireAuth. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
