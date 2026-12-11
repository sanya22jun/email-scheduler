/** Queue names, job payloads and job-id helpers (plan §5). Job ids never contain ':'. */

export const QUEUE = {
  emailSend: 'email-send',
  slackNotify: 'slack-notify',
  searchIndex: 'search-index',
} as const;

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

/** email-send: one job per email, jobId = email.id. */
export interface EmailSendJobData {
  emailId: string;
  /** Reserved send slot (epoch ms) from the throttle script (Phase 7). */
  slotAt?: number;
}

/** slack-notify SENDER_LIMIT payload: everything the Slack message needs (plan §9). */
export interface SenderLimitPayload {
  senderId: string;
  senderEmail: string;
  campaignId: string;
  campaignSubject: string;
  /** The per-sender cap that was reached (N of N/N). */
  limit: number;
  windowStart: string;
  windowEnd: string;
  /** When queued emails for this sender continue (start of the next window). */
  resumeAt: string;
}

/** slack-notify (Phase 11). */
export interface SlackNotifyJobData {
  userId: string;
  kind: 'SENDER_LIMIT' | 'TEST';
  payload: Record<string, unknown>;
}

/** search-index (Phase 10): the processor re-reads the row(s), so the payload is just ids. */
export type SearchIndexJobData =
  { kind: 'EMAIL'; emailId: string } | { kind: 'CAMPAIGN'; campaignId: string };

export const jobIds = {
  emailSend: (emailId: string) => emailId,
  indexEmail: (emailId: string) => `idx-email-${emailId}`,
  indexCampaign: (campaignId: string) => `idx-campaign-${campaignId}`,
};

/** Job retention from plan §5 (not limits on behaviour, so plain constants). */
export const RETENTION = {
  sendCompleted: { age: 24 * 3600, count: 10_000 },
  sendFailed: { age: 7 * 24 * 3600 },
} as const;

/** Rows per createMany (Postgres bind-parameter limit) and jobs per addBulk call. */
export const BATCH = {
  insertRows: 1000,
  enqueueJobs: 500,
} as const;
