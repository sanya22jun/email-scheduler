import express, { Router, type Express } from 'express';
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
      autoLogging: { ignore: (req) => req.url === '/healthz' },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );
  app.use(express.json({ limit: opts.jsonLimit }));
  app.use(cookieParser(opts.cookieSecret));

  app.use(healthRouter(opts.healthProbes, opts.healthTimeoutMs));

  const api = Router();
  for (const router of opts.apiRouters ?? []) api.use(router);
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(opts.logger));
  return app;
}
