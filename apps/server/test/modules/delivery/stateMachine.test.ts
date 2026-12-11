import { afterAll, describe, expect, it } from 'vitest';
import {
  createStateMachine,
  DELIVERY_STATE_UNKNOWN,
} from '../../../src/modules/delivery/stateMachine.js';
import { createTestPrisma, createTestUser } from '../../support/db.js';
import {
  createCampaignWithEmails,
  createTestSender,
  type EmailFixture,
} from '../../support/fixtures.js';

const prisma = createTestPrisma();
const states = createStateMachine(prisma);
afterAll(() => prisma.$disconnect());

async function oneEmail(fixture: EmailFixture = {}) {
  const user = await createTestUser(prisma);
  const sender = await createTestSender(prisma, user);
  const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [fixture]);
  return emailIds[0]!;
}
const row = (id: string) => prisma.email.findUniqueOrThrow({ where: { id } });

describe('claim', () => {
  it('two concurrent claims on the same email: exactly one wins', async () => {
    const id = await oneEmail();
    const results = await Promise.all([states.claim(id, 'job#1'), states.claim(id, 'job#2')]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const r = await row(id);
    expect(r.status).toBe('SENDING');
    expect(['job#1', 'job#2']).toContain(r.claimToken);
  });

  it('20 concurrent claims: still exactly one winner', async () => {
    const id = await oneEmail();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => states.claim(id, `job#${i}`)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('cannot claim an email that is not SCHEDULED', async () => {
    for (const status of ['SENDING', 'SENT', 'FAILED'] as const) {
      expect(await states.claim(await oneEmail({ status }), 'job#1')).toBe(false);
    }
  });
});

describe('transitions out of SENDING require the claim token', () => {
  it('markSent: only the claim holder can record the send', async () => {
    const id = await oneEmail();
    await states.claim(id, 'mine');
    const sent = {
      messageId: '<m@x>',
      previewUrl: 'https://ethereal.email/message/1',
      sentAt: new Date(),
    };
    expect(await states.markSent(id, 'not-mine', sent)).toBe(false);
    expect(await states.markSent(id, 'mine', sent)).toBe(true);
    expect(await row(id)).toMatchObject({
      status: 'SENT',
      messageId: '<m@x>',
      claimToken: null,
      error: null,
    });
    expect(await states.markSent(id, 'mine', sent)).toBe(false); // already SENT
  });

  it('releaseForRetry puts the row back to SCHEDULED and records the error', async () => {
    const id = await oneEmail();
    await states.claim(id, 'mine');
    expect(await states.releaseForRetry(id, 'not-mine', 'x')).toBe(false);
    expect(await states.releaseForRetry(id, 'mine', '421 try later')).toBe(true);
    expect(await row(id)).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
      error: '421 try later',
    });
    expect(await states.claim(id, 'retry')).toBe(true); // claimable again
  });

  it('markFailed records failedAt and truncates long errors', async () => {
    const id = await oneEmail();
    await states.claim(id, 'mine');
    expect(await states.markFailed(id, 'mine', 'e'.repeat(5000), new Date())).toBe(true);
    const r = await row(id);
    expect(r.status).toBe('FAILED');
    expect(r.failedAt).not.toBeNull();
    expect(r.error!.length).toBe(1000);
  });

  it('markStateUnknown fails a SENDING row regardless of token, and nothing else', async () => {
    const id = await oneEmail({ status: 'SENDING', claimToken: 'old-runner' });
    expect(await states.markStateUnknown(id, new Date())).toBe(true);
    expect(await row(id)).toMatchObject({
      status: 'FAILED',
      error: DELIVERY_STATE_UNKNOWN,
      claimToken: null,
    });
    expect(await states.markStateUnknown(await oneEmail({ status: 'SCHEDULED' }), new Date())).toBe(
      false,
    );
  });

  it('a runner whose row was failed meanwhile cannot overwrite it with SENT', async () => {
    const id = await oneEmail();
    await states.claim(id, 'slow-runner');
    await states.markStateUnknown(id, new Date()); // e.g. another runner after a stall
    const ok = await states.markSent(id, 'slow-runner', {
      messageId: '<m@x>',
      previewUrl: null,
      sentAt: new Date(),
    });
    expect(ok).toBe(false);
    expect((await row(id)).status).toBe('FAILED');
  });
});
