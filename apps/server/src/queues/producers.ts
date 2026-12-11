import { Queue, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  BATCH,
  QUEUE,
  RETENTION,
  jobIds,
  type EmailSendJobData,
  type SearchIndexJobData,
  type SlackNotifyJobData,
} from './names.js';
import type { Env } from '../config/schema.js';
import { msUntil } from '../lib/time.js';

export interface QueuePolicy {
  sendMaxAttempts: number;
  sendBackoffMs: number;
  slackAttempts: number;
  slackBackoffMs: number;
  indexAttempts: number;
  indexBackoffMs: number;
  indexDebounceMs: number;
}

/** Maps validated env config to the queue policy. */
export function queuePolicyFromEnv(env: Readonly<Env>): QueuePolicy {
  return {
    sendMaxAttempts: env.SEND_MAX_ATTEMPTS,
    sendBackoffMs: env.SEND_BACKOFF_MS,
    slackAttempts: env.SLACK_NOTIFY_ATTEMPTS,
    slackBackoffMs: env.SLACK_NOTIFY_BACKOFF_MS,
    indexAttempts: env.INDEX_ATTEMPTS,
    indexBackoffMs: env.INDEX_BACKOFF_MS,
    indexDebounceMs: env.INDEX_DEBOUNCE_MS,
  };
}

export interface ProducerOptions {
  connection: Redis;
  policy: QueuePolicy;
  /** BullMQ key prefix; tests use a unique one so they never touch dev queues. */
  prefix?: string;
}

export interface EmailToEnqueue {
  id: string;
  runAt: Date;
}

export interface Producers {
  readonly queues: {
    emailSend: Queue<EmailSendJobData>;
    slackNotify: Queue<SlackNotifyJobData>;
    searchIndex: Queue<SearchIndexJobData>;
  };
  /** Adds one delayed email-send job per email (jobId = email.id, so re-adding is a no-op). */
  enqueueEmails(emails: readonly EmailToEnqueue[], now?: number): Promise<void>;
  enqueueIndexEmail(emailId: string): Promise<void>;
  enqueueIndexCampaign(campaignId: string): Promise<void>;
  enqueueSlack(data: SlackNotifyJobData): Promise<void>;
  close(): Promise<void>;
}

export function createProducers(opts: ProducerOptions): Producers {
  const { policy } = opts;
  const base = { connection: opts.connection, ...(opts.prefix ? { prefix: opts.prefix } : {}) };

  const emailSend = new Queue<EmailSendJobData>(QUEUE.emailSend, {
    ...base,
    defaultJobOptions: {
      attempts: policy.sendMaxAttempts,
      backoff: { type: 'exponential', delay: policy.sendBackoffMs },
      removeOnComplete: RETENTION.sendCompleted,
      removeOnFail: RETENTION.sendFailed,
    },
  });
  const slackNotify = new Queue<SlackNotifyJobData>(QUEUE.slackNotify, {
    ...base,
    defaultJobOptions: {
      attempts: policy.slackAttempts,
      backoff: { type: 'exponential', delay: policy.slackBackoffMs },
      removeOnComplete: true,
    },
  });
  const searchIndex = new Queue<SearchIndexJobData>(QUEUE.searchIndex, {
    ...base,
    defaultJobOptions: {
      attempts: policy.indexAttempts,
      backoff: { type: 'exponential', delay: policy.indexBackoffMs },
      // Free the id on success AND failure, so a later change can always enqueue again.
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  // Debounce: while a job for this id is still waiting, further adds are ignored by BullMQ,
  // and the job reads the latest row when it runs.
  const indexOpts = (jobId: string): JobsOptions => ({ jobId, delay: policy.indexDebounceMs });

  return {
    queues: { emailSend, slackNotify, searchIndex },

    async enqueueEmails(emails, now = Date.now()) {
      for (let i = 0; i < emails.length; i += BATCH.enqueueJobs) {
        const chunk = emails.slice(i, i + BATCH.enqueueJobs);
        await emailSend.addBulk(
          chunk.map((e) => ({
            name: 'send',
            data: { emailId: e.id },
            opts: { jobId: jobIds.emailSend(e.id), delay: msUntil(e.runAt, now) },
          })),
        );
      }
    },

    async enqueueIndexEmail(emailId) {
      await searchIndex.add(
        'email',
        { kind: 'EMAIL', emailId },
        indexOpts(jobIds.indexEmail(emailId)),
      );
    },

    async enqueueIndexCampaign(campaignId) {
      await searchIndex.add(
        'campaign',
        { kind: 'CAMPAIGN', campaignId },
        indexOpts(jobIds.indexCampaign(campaignId)),
      );
    },

    async enqueueSlack(data) {
      await slackNotify.add(data.kind.toLowerCase(), data);
    },

    async close() {
      await Promise.all([emailSend.close(), slackNotify.close(), searchIndex.close()]);
    },
  };
}
