import type { PrismaClient } from '@prisma/client';

/**
 * Email delivery state machine (plan §6.2):  SCHEDULED → SENDING → SENT | FAILED,
 * with SENDING → SCHEDULED to release a claim for a retry.
 *
 * Every transition is ONE conditional UPDATE (`updateMany` = `UPDATE … WHERE …`). Postgres
 * locks the row for the update and, under READ COMMITTED, re-checks the WHERE clause after a
 * concurrent writer commits, so at most one caller can move a row out of a given state.
 * Transitions out of SENDING also require the caller's claimToken, so a runner that lost its
 * claim (e.g. reconciliation marked the row FAILED) can never overwrite the outcome.
 */

const ERROR_MAX_LENGTH = 1000;
const truncate = (s: string) =>
  s.length > ERROR_MAX_LENGTH ? `${s.slice(0, ERROR_MAX_LENGTH - 1)}…` : s;

export const DELIVERY_STATE_UNKNOWN = 'delivery_state_unknown';

export interface SentDetails {
  messageId: string;
  previewUrl: string | null;
  sentAt: Date;
}

export function createStateMachine(prisma: PrismaClient) {
  return {
    /** SCHEDULED → SENDING. True only for the single caller that won the row. */
    async claim(emailId: string, claimToken: string): Promise<boolean> {
      const { count } = await prisma.email.updateMany({
        where: { id: emailId, status: 'SCHEDULED' },
        data: { status: 'SENDING', claimToken },
      });
      return count === 1;
    },

    /** SENDING → SENT, only for the current claim holder. */
    async markSent(emailId: string, claimToken: string, sent: SentDetails): Promise<boolean> {
      const { count } = await prisma.email.updateMany({
        where: { id: emailId, status: 'SENDING', claimToken },
        data: {
          status: 'SENT',
          sentAt: sent.sentAt,
          messageId: sent.messageId,
          previewUrl: sent.previewUrl,
          claimToken: null,
          error: null,
        },
      });
      return count === 1;
    },

    /** SENDING → SCHEDULED after a transient failure, so the BullMQ retry can claim it again. */
    async releaseForRetry(emailId: string, claimToken: string, error: string): Promise<boolean> {
      const { count } = await prisma.email.updateMany({
        where: { id: emailId, status: 'SENDING', claimToken },
        data: { status: 'SCHEDULED', claimToken: null, error: truncate(error) },
      });
      return count === 1;
    },

    /** SENDING → FAILED for the claim holder (last attempt or permanent error). */
    async markFailed(
      emailId: string,
      claimToken: string,
      error: string,
      at: Date,
    ): Promise<boolean> {
      const { count } = await prisma.email.updateMany({
        where: { id: emailId, status: 'SENDING', claimToken },
        data: { status: 'FAILED', failedAt: at, claimToken: null, error: truncate(error) },
      });
      return count === 1;
    },

    /**
     * SENDING (any claim) → FAILED 'delivery_state_unknown'. Used when a runner finds a row
     * already SENDING: a previous runner crashed mid-send, and the mail may or may not have
     * gone out. Failing it instead of resending gives at-most-once delivery.
     */
    async markStateUnknown(emailId: string, at: Date): Promise<boolean> {
      const { count } = await prisma.email.updateMany({
        where: { id: emailId, status: 'SENDING' },
        data: { status: 'FAILED', failedAt: at, claimToken: null, error: DELIVERY_STATE_UNKNOWN },
      });
      return count === 1;
    },
  };
}

export type StateMachine = ReturnType<typeof createStateMachine>;
