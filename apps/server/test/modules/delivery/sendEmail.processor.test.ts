import { DelayedError, UnrecoverableError, type Job } from 'bullmq';
import { pino } from 'pino';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  createSendEmailProcessor,
  isPermanentSmtpError,
  messageIdFor,
} from '../../../src/modules/delivery/sendEmail.processor.js';
import {
  createStateMachine,
  DELIVERY_STATE_UNKNOWN,
} from '../../../src/modules/delivery/stateMachine.js';
import type { SlotReservation } from '../../../src/modules/throttle/reserveSlot.js';
import type { EmailSendJobData, SlackNotifyJobData } from '../../../src/queues/names.js';
import { createTestPrisma, createTestUser } from '../../support/db.js';
import {
  createCampaignWithEmails,
  createTestSender,
  type EmailFixture,
} from '../../support/fixtures.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

const smtpError = (code: number, message = `${code} smtp error`) =>
  Object.assign(new Error(message), { responseCode: code });

type FakeJob = Job<EmailSendJobData> & {
  moveToDelayed: ReturnType<typeof vi.fn>;
  updateData: ReturnType<typeof vi.fn>;
};

/** Minimal stand-in for a BullMQ Job: just what the processor reads and calls. */
function fakeJob(
  emailId: string,
  attemptsMade = 0,
  attempts = 3,
  data: Partial<EmailSendJobData> = {},
) {
  const job = {
    id: emailId,
    data: { emailId, ...data } as EmailSendJobData,
    attemptsMade,
    attemptsStarted: attemptsMade + 1,
    opts: { attempts },
    moveToDelayed: vi.fn(async () => undefined),
    updateData: vi.fn(async (next: EmailSendJobData) => {
      job.data = next;
    }),
  };
  return job as unknown as FakeJob;
}

/** A throttle that always grants "now" unless a test overrides reserve(). */
function fakeThrottle(overrides: Partial<SlotReservation> = {}) {
  return {
    config: { senderGapMs: 2000, senderMax: 5, globalMax: 0, windowMs: 120_000, prefix: 'thr' },
    reserve: vi.fn(async (): Promise<SlotReservation> => ({
      slotAt: Date.now(),
      deferred: false,
      hitSender: false,
      notify: false,
      window: Math.floor(Date.now() / 120_000),
      notifyWindow: null,
      senderCount: 1,
      ...overrides,
    })),
  };
}

function setup(
  sendImpl?: (mail: { messageId: string; to: string }) => Promise<unknown>,
  throttle = fakeThrottle(),
) {
  const sendMail = vi.fn(
    sendImpl ??
      (async (mail: { messageId: string }) => ({
        messageId: mail.messageId,
        response: '250 Accepted [STATUS=new MSGID=abc123]',
      })),
  );
  const enqueueIndexEmail = vi.fn(async () => undefined);
  const enqueueSlack = vi.fn(async (_data: SlackNotifyJobData) => undefined);
  const states = createStateMachine(prisma);
  const process = createSendEmailProcessor({
    prisma,
    states,
    transports: { get: () => ({ sendMail }) as never },
    throttle,
    enqueueIndexEmail,
    enqueueSlack,
    logger: pino({ level: 'silent' }),
  });
  return { process, sendMail, enqueueIndexEmail, enqueueSlack, states, throttle };
}

async function oneEmail(fixture: EmailFixture = {}) {
  const user = await createTestUser(prisma);
  const sender = await createTestSender(prisma, user);
  const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [fixture], {
    subject: 'Hello',
    bodyHtml: '<p>Body</p>',
  });
  return emailIds[0]!;
}
const row = (id: string) => prisma.email.findUniqueOrThrow({ where: { id } });

describe('send pipeline', () => {
  it('sends once, records SENT with the deterministic messageId and Ethereal preview URL', async () => {
    const id = await oneEmail({ toAddress: 'to@example.com' });
    const { process, sendMail, enqueueIndexEmail } = setup();

    expect(await process(fakeJob(id))).toBe('sent');
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      to: 'to@example.com',
      subject: 'Hello',
      html: '<p>Body</p>',
      messageId: messageIdFor(id),
    });
    expect(await row(id)).toMatchObject({
      status: 'SENT',
      messageId: `<${id}@scheduler.local>`,
      previewUrl: 'https://ethereal.email/message/abc123',
      claimToken: null,
    });
    expect(enqueueIndexEmail).toHaveBeenCalledWith(id);
  });

  it('processing the same email twice sends it once', async () => {
    const id = await oneEmail();
    const { process, sendMail } = setup();
    expect(await process(fakeJob(id))).toBe('sent');
    expect(await process(fakeJob(id))).toBe('noop:already-final');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('two runners racing on the same email send it once', async () => {
    const id = await oneEmail();
    const { process, sendMail } = setup();
    const outcomes = await Promise.all([process(fakeJob(id)), process(fakeJob(id))]);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(outcomes.sort()).toEqual(['noop:not-claimed', 'sent']);
  });

  it('is a no-op for a missing row', async () => {
    const { process, sendMail } = setup();
    expect(await process(fakeJob('00000000-0000-4000-8000-000000000000'))).toBe('noop:missing');
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('failures and retries', () => {
  it('a transient SMTP error on attempt 1 of 3 releases the row back to SCHEDULED and rethrows', async () => {
    const id = await oneEmail();
    const { process } = setup(async () => {
      throw smtpError(421, '421 service not available');
    });
    await expect(process(fakeJob(id, 0, 3))).rejects.toThrow('421 service not available');
    expect(await row(id)).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
      error: '421 service not available',
    });
  });

  it('the retry can then succeed', async () => {
    const id = await oneEmail();
    let calls = 0;
    const { process } = setup(async (mail) => {
      calls += 1;
      if (calls === 1) throw new Error('ECONNRESET');
      return { messageId: mail.messageId, response: '250 ok' };
    });
    await expect(process(fakeJob(id, 0))).rejects.toThrow('ECONNRESET');
    expect(await process(fakeJob(id, 1))).toBe('sent');
    expect(await row(id)).toMatchObject({ status: 'SENT', error: null, previewUrl: null });
  });

  it('the last attempt marks the row FAILED and rethrows so BullMQ fails the job', async () => {
    const id = await oneEmail();
    const { process } = setup(async () => {
      throw new Error('ETIMEDOUT');
    });
    const err = await process(fakeJob(id, 2, 3)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UnrecoverableError);
    expect(await row(id)).toMatchObject({ status: 'FAILED', error: 'ETIMEDOUT', claimToken: null });
  });

  it('a permanent 5xx error fails immediately, without using up retries', async () => {
    const id = await oneEmail();
    const { process } = setup(async () => {
      throw smtpError(550, '550 mailbox unavailable');
    });
    await expect(process(fakeJob(id, 0, 3))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await row(id)).toMatchObject({ status: 'FAILED', error: '550 mailbox unavailable' });
  });

  it('a row found SENDING (crash mid-send) becomes FAILED delivery_state_unknown, with no resend', async () => {
    const id = await oneEmail({ status: 'SENDING', claimToken: 'crashed-runner#1' });
    const { process, sendMail } = setup();
    await expect(process(fakeJob(id))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(sendMail).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ status: 'FAILED', error: DELIVERY_STATE_UNKNOWN });
  });

  it('if recording SENT fails after the mail went out, the claim is NOT released (no duplicate)', async () => {
    const id = await oneEmail();
    const { process, sendMail, states } = setup();
    const markSent = vi.spyOn(states, 'markSent').mockRejectedValueOnce(new Error('db down'));

    await expect(process(fakeJob(id, 0))).rejects.toThrow('db down');
    expect((await row(id)).status).toBe('SENDING'); // not released for retry

    markSent.mockRestore();
    await expect(process(fakeJob(id, 1))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect((await row(id)).error).toBe(DELIVERY_STATE_UNKNOWN);
  });

  it('a failing search-index enqueue never breaks the send', async () => {
    const id = await oneEmail();
    const { process, enqueueIndexEmail } = setup();
    enqueueIndexEmail.mockRejectedValue(new Error('redis down'));
    expect(await process(fakeJob(id))).toBe('sent');
  });
});

describe('throttle step', () => {
  it('postpones to a future slot: saves slotAt, shows the real time, moves to delayed, no send', async () => {
    const id = await oneEmail();
    const slotAt = Date.now() + 60_000;
    const { process, sendMail, enqueueIndexEmail } = setup(undefined, fakeThrottle({ slotAt }));
    const job = fakeJob(id);

    await expect(process(job, 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect(job.updateData).toHaveBeenCalledWith({ emailId: id, slotAt });
    expect(job.moveToDelayed).toHaveBeenCalledWith(slotAt, 'tok');
    expect(sendMail).not.toHaveBeenCalled();
    expect(enqueueIndexEmail).toHaveBeenCalledWith(id);
    const r = await row(id);
    expect(r.status).toBe('SCHEDULED');
    expect(r.scheduledAt.getTime()).toBe(slotAt);
    expect(r.deferCount).toBe(0); // same window: gap-only postponement is not "throttled"
  });

  it('counts a push into a later window as a deferral', async () => {
    const id = await oneEmail();
    const { process } = setup(
      undefined,
      fakeThrottle({ slotAt: Date.now() + 120_000, deferred: true }),
    );
    await expect(process(fakeJob(id), 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect((await row(id)).deferCount).toBe(1);
  });

  it('never re-reserves: a job whose slot is due just sends', async () => {
    const id = await oneEmail();
    const throttle = fakeThrottle();
    const { process, sendMail } = setup(undefined, throttle);
    expect(await process(fakeJob(id, 0, 3, { slotAt: Date.now() - 5 }))).toBe('sent');
    expect(throttle.reserve).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('a job that wakes early goes back to the SAME slot without reserving again', async () => {
    const id = await oneEmail();
    const throttle = fakeThrottle();
    const { process, sendMail } = setup(undefined, throttle);
    const slotAt = Date.now() + 10_000;
    const job = fakeJob(id, 0, 3, { slotAt });
    await expect(process(job, 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect(job.moveToDelayed).toHaveBeenCalledWith(slotAt, 'tok');
    expect(throttle.reserve).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('passes the campaign gap and hourly limit to the throttle', async () => {
    const user = await createTestUser(prisma);
    const sender = await createTestSender(prisma, user);
    const { campaignId, emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [{}], {
      subject: 'S',
      bodyHtml: '<p>B</p>',
    });
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { delayMs: 7000, hourlyLimit: 3 },
    });
    const throttle = fakeThrottle();
    const { process } = setup(undefined, throttle);
    await process(fakeJob(emailIds[0]!));
    expect(throttle.reserve).toHaveBeenCalledWith({
      senderId: sender.id,
      campaignId,
      campaignGapMs: 7000,
      campaignMax: 3,
    });
  });

  it('enqueues one SENDER_LIMIT Slack job when the reservation says notify', async () => {
    const id = await oneEmail();
    const windowMs = 120_000;
    const w = Math.floor(Date.now() / windowMs);
    const { process, enqueueSlack } = setup(
      undefined,
      fakeThrottle({
        slotAt: (w + 1) * windowMs,
        deferred: true,
        hitSender: true,
        notify: true,
        notifyWindow: w,
      }),
    );
    await expect(process(fakeJob(id), 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect(enqueueSlack).toHaveBeenCalledTimes(1);
    const data = enqueueSlack.mock.calls[0]![0] as {
      kind: string;
      payload: Record<string, unknown>;
    };
    expect(data.kind).toBe('SENDER_LIMIT');
    expect(data.payload).toMatchObject({
      limit: 5,
      windowStart: new Date(w * windowMs).toISOString(),
      resumeAt: new Date((w + 1) * windowMs).toISOString(),
    });
  });

  it('a Slack enqueue failure never blocks the send', async () => {
    const id = await oneEmail();
    const { process, enqueueSlack } = setup(undefined, fakeThrottle({ notify: true }));
    enqueueSlack.mockRejectedValue(new Error('redis down'));
    expect(await process(fakeJob(id))).toBe('sent');
  });

  it('a transient SMTP failure clears slotAt so the retry reserves a fresh slot', async () => {
    const id = await oneEmail();
    const { process } = setup(async () => {
      throw smtpError(421);
    });
    const job = fakeJob(id, 0, 3, { slotAt: Date.now() });
    await expect(process(job)).rejects.toThrow('421');
    expect(job.data.slotAt).toBeUndefined();
  });
});

describe('isPermanentSmtpError', () => {
  it('treats SMTP 5xx as permanent, everything else as transient', () => {
    expect(isPermanentSmtpError(smtpError(550))).toBe(true);
    expect(isPermanentSmtpError(smtpError(535))).toBe(true);
    expect(isPermanentSmtpError(smtpError(421))).toBe(false);
    expect(isPermanentSmtpError(new Error('ECONNREFUSED'))).toBe(false);
    expect(isPermanentSmtpError(null)).toBe(false);
  });
});
