import { randomBytes } from 'node:crypto';
import { UnrecoverableError, type Job } from 'bullmq';
import { pino } from 'pino';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createSecretBox } from '../../../src/lib/crypto.js';
import { senderLimitMessage } from '../../../src/modules/slack/messages.js';
import { createNotifierProcessor } from '../../../src/modules/slack/notifier.processor.js';
import type { SenderLimitPayload, SlackNotifyJobData } from '../../../src/queues/names.js';
import { createTestPrisma, createTestUser } from '../../support/db.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

const box = createSecretBox(randomBytes(32).toString('base64'));
const WEBHOOK = 'https://hooks.slack.test/services/T000/B000/secret';

const payload: SenderLimitPayload = {
  senderId: 's1',
  senderEmail: 'sender@ethereal.email',
  campaignId: 'c1',
  campaignSubject: 'Q3 <launch> & pricing',
  limit: 5,
  windowStart: '2026-12-11T09:48:00.000Z',
  windowEnd: '2026-12-11T09:50:00.000Z',
  resumeAt: '2026-12-11T09:50:00.000Z',
};

const job = (userId: string, kind: SlackNotifyJobData['kind'] = 'SENDER_LIMIT') =>
  ({
    id: 'job-1',
    data: { userId, kind, payload: kind === 'SENDER_LIMIT' ? { ...payload } : {} },
  }) as Job<SlackNotifyJobData>;

function setup(status = 200, body = 'ok') {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }));
  const process = createNotifierProcessor({
    prisma,
    decrypt: box.decrypt,
    logger: pino({ level: 'silent' }),
    timeoutMs: 1000,
    fetch,
  });
  return { process, fetch };
}

async function connected(active = true) {
  const user = await createTestUser(prisma);
  await prisma.slackIntegration.create({
    data: {
      userId: user.id,
      teamId: 'T000',
      teamName: 'Acme',
      channelName: '#alerts',
      webhookUrlEnc: box.encrypt(WEBHOOK),
      accessTokenEnc: box.encrypt('xoxb-token'),
      active,
    },
  });
  return user;
}
const integration = (userId: string) =>
  prisma.slackIntegration.findUniqueOrThrow({ where: { userId } });

describe('slack notifier', () => {
  it('no integration → completes without throwing and without calling Slack', async () => {
    const user = await createTestUser(prisma);
    const { process, fetch } = setup();
    await expect(process(job(user.id))).resolves.toBe('skipped:no-integration');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('inactive integration → completes silently', async () => {
    const user = await connected(false);
    const { process, fetch } = setup();
    await expect(process(job(user.id))).resolves.toBe('skipped:inactive');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts the SENDER_LIMIT Block Kit message to the decrypted webhook', async () => {
    const user = await connected();
    const { process, fetch } = setup();
    await expect(process(job(user.id))).resolves.toBe('posted');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(WEBHOOK);
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toEqual(senderLimitMessage(payload));
  });

  it('posts a TEST message', async () => {
    const user = await connected();
    const { process, fetch } = setup();
    await process(job(user.id, 'TEST'));
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body)).text).toContain(
      'connected in #alerts',
    );
  });

  it.each([403, 404, 410])('%i → integration marked inactive, job completes', async (status) => {
    const user = await connected();
    const { process } = setup(status, 'no_service');
    await expect(process(job(user.id))).resolves.toBe('deactivated');
    expect((await integration(user.id)).active).toBe(false);
  });

  it('a reconnect in the meantime is not switched off by an old webhook failure', async () => {
    const user = await connected();
    const fetch = vi.fn(async () => {
      // While the old webhook call is in flight, the user reconnects (new webhook).
      await prisma.slackIntegration.update({
        where: { userId: user.id },
        data: { webhookUrlEnc: box.encrypt(`${WEBHOOK}-new`), active: true },
      });
      return new Response('no_service', { status: 404 });
    });
    const process = createNotifierProcessor({
      prisma,
      decrypt: box.decrypt,
      logger: pino({ level: 'silent' }),
      timeoutMs: 1000,
      fetch,
    });
    await process(job(user.id));
    expect((await integration(user.id)).active).toBe(true);
  });

  it.each([500, 503, 429])('%i → throws so BullMQ retries', async (status) => {
    const user = await connected();
    const { process } = setup(status, 'busy');
    const err = await process(job(user.id)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UnrecoverableError);
    expect((await integration(user.id)).active).toBe(true);
  });

  it('400 (a bad payload) fails without retrying', async () => {
    const user = await connected();
    const { process } = setup(400, 'invalid_blocks');
    await expect(process(job(user.id))).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('a network error throws (retry)', async () => {
    const user = await connected();
    const process = createNotifierProcessor({
      prisma,
      decrypt: box.decrypt,
      logger: pino({ level: 'silent' }),
      timeoutMs: 1000,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(process(job(user.id))).rejects.toThrow('fetch failed');
  });

  it('reads the integration at processing time: connecting later takes effect at once', async () => {
    const user = await createTestUser(prisma);
    const { process } = setup();
    expect(await process(job(user.id))).toBe('skipped:no-integration');
    await prisma.slackIntegration.create({
      data: {
        userId: user.id,
        teamId: 'T',
        teamName: 'Acme',
        channelName: '#alerts',
        webhookUrlEnc: box.encrypt(WEBHOOK),
        accessTokenEnc: box.encrypt('xoxb'),
      },
    });
    expect(await process(job(user.id))).toBe('posted');
  });
});

describe('slack messages', () => {
  it('shows sender, N/N, the UTC window, the campaign and the resume time; escapes mrkdwn', () => {
    const msg = senderLimitMessage(payload);
    const text = JSON.stringify(msg.blocks);
    expect(text).toContain('sender@ethereal.email');
    expect(text).toContain('5/5');
    expect(text).toContain('09:48–09:50 UTC');
    expect(text).toContain('Q3 &lt;launch&gt; &amp; pricing');
    expect(text).toContain('resume at *09:50 UTC*');
    expect(msg.text).toContain('Sending limit reached');
  });
});
