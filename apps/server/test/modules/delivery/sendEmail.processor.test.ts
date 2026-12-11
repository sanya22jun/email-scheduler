import { UnrecoverableError, type Job } from 'bullmq';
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
import type { EmailSendJobData } from '../../../src/queues/names.js';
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

/** Minimal stand-in for a BullMQ Job: just what the processor reads. */
function fakeJob(emailId: string, attemptsMade = 0, attempts = 3) {
  return {
    id: emailId,
    data: { emailId },
    attemptsMade,
    attemptsStarted: attemptsMade + 1,
    opts: { attempts },
  } as unknown as Job<EmailSendJobData>;
}

function setup(sendImpl?: (mail: { messageId: string; to: string }) => Promise<unknown>) {
  const sendMail = vi.fn(
    sendImpl ??
      (async (mail: { messageId: string }) => ({
        messageId: mail.messageId,
        response: '250 Accepted [STATUS=new MSGID=abc123]',
      })),
  );
  const enqueueIndexEmail = vi.fn(async () => undefined);
  const states = createStateMachine(prisma);
  const process = createSendEmailProcessor({
    prisma,
    states,
    transports: { get: () => ({ sendMail }) as never },
    enqueueIndexEmail,
    logger: pino({ level: 'silent' }),
  });
  return { process, sendMail, enqueueIndexEmail, states };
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

describe('isPermanentSmtpError', () => {
  it('treats SMTP 5xx as permanent, everything else as transient', () => {
    expect(isPermanentSmtpError(smtpError(550))).toBe(true);
    expect(isPermanentSmtpError(smtpError(535))).toBe(true);
    expect(isPermanentSmtpError(smtpError(421))).toBe(false);
    expect(isPermanentSmtpError(new Error('ECONNREFUSED'))).toBe(false);
    expect(isPermanentSmtpError(null)).toBe(false);
  });
});
