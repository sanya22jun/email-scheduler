import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import type { Queue } from 'bullmq';
import type { Router } from 'express';

export const BOARD_PATH = '/admin/queues';

/**
 * Bull Board for the three queues, read-write (retry / promote / clean from the UI, plan §11).
 * The caller mounts it behind basic auth.
 */
export function createBoardRouter(queues: readonly Queue[], basePath = BOARD_PATH): Router {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(basePath);
  createBullBoard({
    queues: queues.map((q) => new BullMQAdapter(q)),
    serverAdapter,
    options: { uiConfig: { boardTitle: 'Email Scheduler' } },
  });
  return serverAdapter.getRouter() as Router;
}
