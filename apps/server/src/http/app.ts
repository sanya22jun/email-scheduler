import express, { Router, type Express, type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { healthRouter, type HealthProbes } from './routes/health.js';

export interface AppOptions {
  logger: Logger;
  /** Signs cookies (e.g. the short-lived OAuth state cookie). */
  cookieSecret: string;
  jsonLimit: string;
  healthProbes: HealthProbes;
  healthTimeoutMs: number;
  /** Feature routers mounted under /api (added phase by phase). */
  apiRouters?: Router[];
  /** Other mounts outside /api, e.g. Bull Board at /admin/queues (behind basic auth). */
  mounts?: { path: string; handlers: RequestHandler[] }[];
}

/** Express app factory. No listening, no globals: server.ts and tests both build it. */
export function createApp(opts: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  // Requests arrive through the Next.js rewrite on the same machine.
  app.set('trust proxy', 'loopback');

  app.use(
    pinoHttp({
      logger: opts.logger,
      // Skip health checks and Bull Board's static assets / UI polling.
      autoLogging: {
        ignore: (req) =>
          req.url === '/healthz' ||
          (req.url?.startsWith('/admin/') === true && req.method === 'GET'),
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );
  app.use(express.json({ limit: opts.jsonLimit }));
  app.use(cookieParser(opts.cookieSecret));

  // /healthz for infra probes hitting Express directly; /api/healthz for the browser, which
  // only reaches the API through the Next.js /api/* rewrite.
  const health = healthRouter(opts.healthProbes, opts.healthTimeoutMs);
  app.use(health);

  const api = Router();
  api.use(health);
  for (const router of opts.apiRouters ?? []) api.use(router);
  app.use('/api', api);

  for (const mount of opts.mounts ?? []) app.use(mount.path, ...mount.handlers);

  app.use(notFoundHandler);
  app.use(createErrorHandler(opts.logger));
  return app;
}
