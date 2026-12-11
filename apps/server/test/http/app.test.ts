import { Router } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/http/app.js';
import { validate } from '../../src/http/middleware/validate.js';
import { AppError, conflict } from '../../src/lib/errors.js';
import type { HealthProbes } from '../../src/http/routes/health.js';

const logger = pino({ level: 'silent' });
const okProbes: HealthProbes = {
  db: async () => 1,
  redis: async () => 'PONG',
  elasticsearch: async () => true,
};

function buildApp(probes: HealthProbes = okProbes) {
  const testRouter = Router();
  testRouter.post(
    '/echo/:id',
    validate({
      params: z.object({ id: z.string().uuid() }),
      query: z.object({ limit: z.coerce.number().int().max(100).default(25) }),
      body: z.object({ name: z.string().min(1) }),
    }),
    (req, res) => {
      res.json({ id: req.params.id, limit: req.query.limit, name: req.body.name });
    },
  );
  testRouter.get('/app-error', () => {
    throw conflict('Already exists', { field: 'x' });
  });
  testRouter.get('/teapot', () => {
    throw new AppError(418, 'TEAPOT', 'short and stout');
  });
  testRouter.get('/boom', async () => {
    throw new Error('secret internal detail');
  });

  return createApp({
    logger,
    cookieSecret: 'c'.repeat(32),
    jsonLimit: '1kb',
    healthProbes: probes,
    healthTimeoutMs: 200,
    apiRouters: [testRouter],
  });
}

const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('validate middleware', () => {
  it('passes parsed and defaulted values to the handler', async () => {
    const res = await request(buildApp()).post(`/api/echo/${uuid}`).send({ name: 'Ada' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: uuid, limit: 25, name: 'Ada' });
  });

  it('coerces query values (Express 5 read-only req.query)', async () => {
    const res = await request(buildApp()).post(`/api/echo/${uuid}?limit=10`).send({ name: 'Ada' });
    expect(res.body.limit).toBe(10);
  });

  it('turns zod errors into 400 VALIDATION_ERROR with details', async () => {
    const res = await request(buildApp()).post('/api/echo/not-a-uuid').send({ name: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'id' })]);
  });

  it('validates the body', async () => {
    const res = await request(buildApp()).post(`/api/echo/${uuid}`).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('name');
  });
});

describe('error handler', () => {
  it('maps AppError to its status, code and details', async () => {
    const res = await request(buildApp()).get('/api/app-error');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: 'CONFLICT', message: 'Already exists', details: { field: 'x' } },
    });
  });

  it('omits details when the AppError has none', async () => {
    const res = await request(buildApp()).get('/api/teapot');
    expect(res.status).toBe(418);
    expect(res.body).toEqual({ error: { code: 'TEAPOT', message: 'short and stout' } });
  });

  it('hides unknown errors behind a generic 500 (async handler, Express 5)', async () => {
    const res = await request(buildApp()).get('/api/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error' } });
  });

  it('returns 400 INVALID_JSON for a malformed body', async () => {
    const res = await request(buildApp())
      .post(`/api/echo/${uuid}`)
      .set('content-type', 'application/json')
      .send('{"name":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 413 PAYLOAD_TOO_LARGE over the JSON limit', async () => {
    const res = await request(buildApp())
      .post(`/api/echo/${uuid}`)
      .send({ name: 'x'.repeat(2048) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns 404 NOT_FOUND in the standard shape for unknown routes', async () => {
    const res = await request(buildApp()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /healthz', () => {
  it('returns 200 when every dependency is up', async () => {
    const res = await request(buildApp()).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(Object.keys(res.body.checks)).toEqual(['db', 'redis', 'elasticsearch']);
    for (const check of Object.values(res.body.checks)) {
      expect(check).toMatchObject({ status: 'ok' });
    }
  });

  it('returns 503 and names the failing dependency', async () => {
    const res = await request(
      buildApp({
        ...okProbes,
        elasticsearch: async () => {
          throw new Error('connect ECONNREFUSED');
        },
      }),
    ).get('/healthz');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.elasticsearch).toMatchObject({
      status: 'down',
      error: 'connect ECONNREFUSED',
    });
    expect(res.body.checks.db.status).toBe('ok');
  });

  it('is also served under /api for the web app (Next.js /api/* rewrite)', async () => {
    const res = await request(buildApp()).get('/api/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('marks a hanging dependency as down after the timeout', async () => {
    const res = await request(
      buildApp({ ...okProbes, redis: () => new Promise(() => undefined) }),
    ).get('/healthz');
    expect(res.status).toBe(503);
    expect(res.body.checks.redis).toMatchObject({ status: 'down', error: 'timed out after 200ms' });
  });
});
