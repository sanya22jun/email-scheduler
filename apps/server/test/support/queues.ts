import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { createProducers, type Producers, type QueuePolicy } from '../../src/queues/producers.js';

export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';

export const testPolicy: QueuePolicy = {
  sendMaxAttempts: 3,
  sendBackoffMs: 50,
  slackAttempts: 2,
  slackBackoffMs: 50,
  indexAttempts: 2,
  indexBackoffMs: 50,
  indexDebounceMs: 0,
};

/**
 * Real BullMQ queues under a unique key prefix, so tests never see dev jobs or each other's.
 * `cleanup()` deletes every key under the prefix.
 */
export function createTestQueues(policy: Partial<QueuePolicy> = {}) {
  const prefix = `test-${randomBytes(4).toString('hex')}`;
  const connection = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const producers = createProducers({ connection, prefix, policy: { ...testPolicy, ...policy } });

  return {
    prefix,
    connection,
    producers,
    /** A fresh connection for a Worker (BullMQ needs maxRetriesPerRequest: null). */
    workerConnection: () => new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null }),
    async cleanup() {
      await Promise.all(
        Object.values(producers.queues).map((q) =>
          q.obliterate({ force: true }).catch(() => undefined),
        ),
      );
      await producers.close();
      await connection.quit();
    },
  };
}

/** Producers stand-in that only records calls (for tests that don't care about Redis). */
export function recordingProducers(): Producers & { calls: { method: string; args: unknown[] }[] } {
  const calls: { method: string; args: unknown[] }[] = [];
  const record =
    (method: string) =>
    async (...args: unknown[]) => {
      calls.push({ method, args });
    };
  return {
    calls,
    queues: {} as Producers['queues'],
    enqueueEmails: record('enqueueEmails'),
    enqueueIndexEmail: record('enqueueIndexEmail'),
    enqueueIndexCampaign: record('enqueueIndexCampaign'),
    enqueueSlack: record('enqueueSlack'),
    close: async () => undefined,
  };
}
