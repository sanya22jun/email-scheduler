import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { SLACK_RESULT, type SlackStatus } from '@app/shared';
import { AppError } from '../../lib/errors.js';
import type { SessionService } from '../../modules/auth/session.js';
import { saveIntegration, type SlackOAuth } from '../../modules/slack/oauth.js';
import type { SlackNotifyJobData } from '../../queues/names.js';
import { currentUser, requireAuth } from '../middleware/requireAuth.js';

export interface SlackRouterDeps {
  prisma: PrismaClient;
  sessions: SessionService;
  oauth: SlackOAuth;
  encrypt: (plain: string) => string;
  decrypt: (enc: string) => string;
  enqueueSlack: (data: SlackNotifyJobData) => Promise<void>;
  webAppUrl: string;
}

/** Slack integration endpoints (plan §9). */
export function slackRouter(deps: SlackRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.sessions);
  const backTo = (result: string) =>
    `${deps.webAppUrl}/scheduled?slack=${encodeURIComponent(result)}`;

  router.get('/integrations/slack/status', auth, async (req, res) => {
    const row = await deps.prisma.slackIntegration.findUnique({
      where: { userId: currentUser(req).id },
      select: { teamName: true, channelName: true, active: true },
    });
    const body: SlackStatus = row
      ? {
          connected: true,
          teamName: row.teamName,
          channelName: row.channelName,
          active: row.active,
        }
      : { connected: false };
    res.json(body);
  });

  router.get('/integrations/slack/connect', auth, async (req, res) => {
    res.redirect(302, await deps.oauth.authorizeUrl(currentUser(req).id));
  });

  // No session here: the user is identified by the signed, single-use state.
  router.get('/integrations/slack/callback', async (req, res) => {
    const { code, state, error } = req.query;
    if (typeof state !== 'string' || (typeof code !== 'string' && typeof error !== 'string')) {
      req.log.warn('slack callback without state/code');
      return res.redirect(302, backTo(SLACK_RESULT.error));
    }
    try {
      const userId = await deps.oauth.consumeState(state);
      if (typeof error === 'string' || typeof code !== 'string') {
        // e.g. access_denied when the user clicks Cancel on Slack's screen.
        req.log.info({ error }, 'slack authorization not granted');
        return res.redirect(302, backTo(SLACK_RESULT.error));
      }
      const grant = await deps.oauth.exchangeCode(code);
      await saveIntegration(deps.prisma, deps.encrypt, userId, grant);
      req.log.info({ userId, team: grant.teamName, channel: grant.channelName }, 'slack connected');
      res.redirect(302, backTo(SLACK_RESULT.connected));
    } catch (err) {
      req.log.warn({ err }, 'slack callback failed');
      res.redirect(302, backTo(SLACK_RESULT.error));
    }
  });

  router.delete('/integrations/slack', auth, async (req, res) => {
    const userId = currentUser(req).id;
    const row = await deps.prisma.slackIntegration.findUnique({ where: { userId } });
    if (row) {
      try {
        await deps.oauth.revoke(deps.decrypt(row.accessTokenEnc));
      } catch (err) {
        req.log.warn({ err }, 'slack auth.revoke failed (ignored)');
      }
      await deps.prisma.slackIntegration.deleteMany({ where: { userId } });
    }
    res.status(204).end();
  });

  router.post('/integrations/slack/test', auth, async (req, res) => {
    const userId = currentUser(req).id;
    const row = await deps.prisma.slackIntegration.findUnique({
      where: { userId },
      select: { active: true },
    });
    if (!row) throw new AppError(409, 'SLACK_NOT_CONNECTED', 'Connect Slack first');
    if (!row.active) {
      throw new AppError(409, 'SLACK_INACTIVE', 'Slack rejected the last message; reconnect Slack');
    }
    await deps.enqueueSlack({ userId, kind: 'TEST', payload: {} });
    res.status(202).json({ queued: true });
  });

  return router;
}
