import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { listEmailsQuerySchema, type ListEmailsQuery } from '@app/shared';
import type { SessionService } from '../../modules/auth/session.js';
import { emailDetail, emailStats, listEmails } from '../../modules/emails/queries.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';

export interface EmailsRouterDeps {
  prisma: PrismaClient;
  sessions: SessionService;
}

/** All endpoints are scoped to the signed-in user. */
export function emailsRouter(deps: EmailsRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.sessions);

  router.get('/emails', auth, validate({ query: listEmailsQuerySchema }), async (req, res) => {
    res.json(
      await listEmails(deps.prisma, currentUser(req).id, req.query as unknown as ListEmailsQuery),
    );
  });

  // Registered before /emails/:id so "stats" is not taken for an id.
  router.get('/emails/stats', auth, async (req, res) => {
    res.json(await emailStats(deps.prisma, currentUser(req).id));
  });

  router.get(
    '/emails/:id',
    auth,
    validate({ params: z.object({ id: z.string().uuid() }) }),
    async (req, res) => {
      res.json(await emailDetail(deps.prisma, currentUser(req).id, req.params.id as string));
    },
  );

  return router;
}
