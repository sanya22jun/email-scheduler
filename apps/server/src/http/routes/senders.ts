import { Router } from 'express';
import type { ListSendersResponse } from '@app/shared';
import { ensureSenders, type ProvisionDeps } from '../../modules/senders/provision.js';
import type { SessionService } from '../../modules/auth/session.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';

export interface SendersRouterDeps {
  sessions: SessionService;
  provision: ProvisionDeps;
}

export function sendersRouter(deps: SendersRouterDeps): Router {
  const router = Router();

  // Lists the user's senders, provisioning Ethereal accounts on first call.
  // Only id/label/fromEmail leave the server; SMTP credentials never do.
  router.get('/senders', requireAuth(deps.sessions), async (req, res) => {
    const senders = await ensureSenders(deps.provision, currentUser(req).id);
    const body: ListSendersResponse = {
      senders: senders.map(({ id, label, fromEmail }) => ({ id, label, fromEmail })),
    };
    res.json(body);
  });

  return router;
}
