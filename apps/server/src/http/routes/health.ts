import { Router } from 'express';
import { withTimeout } from '../../lib/time.js';

/** A probe resolves when the dependency is reachable and throws otherwise. */
export type HealthProbe = () => Promise<unknown>;
export type HealthProbes = Record<string, HealthProbe>;

interface CheckResult {
  status: 'ok' | 'down';
  latencyMs: number;
  error?: string;
}

/** GET /healthz → 200 when every dependency answers, 503 with per-dependency status otherwise. */
export function healthRouter(probes: HealthProbes, timeoutMs: number): Router {
  const router = Router();

  router.get('/healthz', async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(probes).map(async ([name, probe]): Promise<[string, CheckResult]> => {
        const started = performance.now();
        try {
          await withTimeout(probe(), timeoutMs);
          return [name, { status: 'ok', latencyMs: Math.round(performance.now() - started) }];
        } catch (err) {
          return [
            name,
            {
              status: 'down',
              latencyMs: Math.round(performance.now() - started),
              error: err instanceof Error ? err.message : String(err),
            },
          ];
        }
      }),
    );
    const checks = Object.fromEntries(entries);
    const ok = entries.every(([, r]) => r.status === 'ok');
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks });
  });

  return router;
}
