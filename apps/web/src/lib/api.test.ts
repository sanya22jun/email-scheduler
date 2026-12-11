import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, authRedirect } from './api';

const respond = (status: number, body?: unknown) =>
  vi.fn(async () =>
    body === undefined
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
  );

afterEach(() => vi.unstubAllGlobals());

describe('api()', () => {
  it('calls same-origin /api with cookies and a query string, skipping empty values', async () => {
    const fetch = respond(200, { ok: 1 });
    vi.stubGlobal('fetch', fetch);
    await expect(
      api('/emails', { query: { tab: 'sent', cursor: undefined, q: '' } }),
    ).resolves.toEqual({ ok: 1 });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/emails?tab=sent');
    expect(init.credentials).toBe('include');
  });

  it('sends JSON bodies and extra headers', async () => {
    const fetch = respond(201, { id: 'c1' });
    vi.stubGlobal('fetch', fetch);
    await api('/campaigns', {
      method: 'POST',
      body: { a: 1 },
      headers: { 'Idempotency-Key': 'k' },
    });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      'Idempotency-Key': 'k',
    });
  });

  it('parses the shared error shape into ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      respond(409, { error: { code: 'SLACK_NOT_CONNECTED', message: 'Connect Slack first' } }),
    );
    const err = await api('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: 'SLACK_NOT_CONNECTED',
      message: 'Connect Slack first',
    });
  });

  it('non-JSON errors still become ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 })),
    );
    await expect(api('/x')).rejects.toMatchObject({ status: 502, code: 'HTTP_ERROR' });
  });

  it('401 redirects to /login and throws', async () => {
    const toLogin = vi.spyOn(authRedirect, 'toLogin').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', respond(401, { error: { code: 'UNAUTHORIZED', message: 'Sign in' } }));
    await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(toLogin).toHaveBeenCalledOnce();
  });

  it('204 resolves to undefined; network failure → NETWORK_ERROR', async () => {
    vi.stubGlobal('fetch', respond(204));
    await expect(api('/integrations/slack', { method: 'DELETE' })).resolves.toBeUndefined();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(api('/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });
});
