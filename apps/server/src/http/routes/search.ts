import type { Client } from '@elastic/elasticsearch';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { searchEmailsQuerySchema, type SearchEmailsQuery } from '@app/shared';
import { searchEmails } from '../../modules/search/searchEmails.js';
import type { SessionService } from '../../modules/auth/session.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';

export interface SearchRouterDeps {
  prisma: PrismaClient;
  es: Client;
  index: string;
  sessions: SessionService;
}

/** Mount before the emails router: `/emails/:id` would otherwise claim "search". */
export function searchRouter(deps: SearchRouterDeps): Router {
  const router = Router();
  router.get(
    '/emails/search',
    requireAuth(deps.sessions),
    validate({ query: searchEmailsQuerySchema }),
    async (req, res) => {
      const query = req.query as unknown as SearchEmailsQuery;
      res.json(await searchEmails(deps, currentUser(req).id, query));
    },
  );
  return router;
}
