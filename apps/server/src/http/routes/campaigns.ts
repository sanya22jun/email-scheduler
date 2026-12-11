import { Router } from 'express';
import { createCampaignRequestSchema, idempotencyKeySchema } from '@app/shared';
import { badRequest } from '../../lib/errors.js';
import type { SessionService } from '../../modules/auth/session.js';
import { createCampaign, type CreateCampaignDeps } from '../../modules/campaigns/createCampaign.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';

export interface CampaignsRouterDeps {
  sessions: SessionService;
  campaigns: CreateCampaignDeps;
}

export function campaignsRouter(deps: CampaignsRouterDeps): Router {
  const router = Router();

  // POST /api/campaigns — 201 when created, 200 when the Idempotency-Key was seen before.
  router.post(
    '/campaigns',
    requireAuth(deps.sessions),
    validate({ body: createCampaignRequestSchema }),
    async (req, res) => {
      const header = req.get('Idempotency-Key');
      if (!header) throw badRequest('Idempotency-Key header is required');
      const key = idempotencyKeySchema.safeParse(header);
      if (!key.success)
        throw badRequest(`Idempotency-Key ${key.error.issues[0]?.message ?? 'is invalid'}`);

      const result = await createCampaign(deps.campaigns, {
        userId: currentUser(req).id,
        idempotencyKey: key.data,
        request: req.body,
      });
      if (!result.created) res.set('Idempotent-Replayed', 'true');
      res.status(result.created ? 201 : 200).json(result.response);
    },
  );

  return router;
}
