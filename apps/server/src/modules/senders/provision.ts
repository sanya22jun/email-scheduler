import type { PrismaClient, Sender } from '@prisma/client';
import type { TestAccount } from 'nodemailer';
import { serviceUnavailable } from '../../lib/errors.js';

/** Namespace for pg_advisory_xact_lock(int, int), so other features can use their own locks. */
export const PROVISION_LOCK_NAMESPACE = 4201;

export interface ProvisionDeps {
  prisma: PrismaClient;
  /** nodemailer.createTestAccount in production; a stub in tests. */
  createAccount: () => Promise<TestAccount>;
  encrypt: (plaintext: string) => string;
  sendersPerUser: number;
  timeoutMs: number;
}

const byCreation = [{ createdAt: 'asc' as const }, { label: 'asc' as const }];

/**
 * Returns the user's senders, creating `sendersPerUser` Ethereal accounts the first time.
 *
 * Concurrency: a transaction-scoped advisory lock keyed on the user id serialises
 * provisioning per user. Whoever gets the lock second re-checks and finds the
 * senders the first caller committed, so parallel first requests never double-provision.
 */
export async function ensureSenders(deps: ProvisionDeps, userId: string): Promise<Sender[]> {
  const existing = await deps.prisma.sender.findMany({ where: { userId }, orderBy: byCreation });
  if (existing.length > 0) return existing;

  return deps.prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PROVISION_LOCK_NAMESPACE}::int4, hashtext(${userId}::text))`;

      const again = await tx.sender.findMany({ where: { userId }, orderBy: byCreation });
      if (again.length > 0) return again;

      const accounts = await Promise.all(
        Array.from({ length: deps.sendersPerUser }, () => deps.createAccount()),
      );
      // Every sender must be its own Ethereal account, never shared within or across users:
      // the hourly cap is enforced per sender, and each user's mail must stay in their inbox.
      const addresses = accounts.map((a) => a.user);
      const taken = await tx.sender.count({ where: { fromEmail: { in: addresses } } });
      if (new Set(addresses).size !== addresses.length || taken > 0) {
        throw serviceUnavailable('Could not create separate sender accounts; please try again');
      }
      // Distinct createdAt values keep "Sender 1..N" in order even past 9.
      const base = Date.now();
      return tx.sender.createManyAndReturn({
        data: accounts.map((account, i) => ({
          userId,
          label: `Sender ${i + 1}`,
          fromEmail: account.user,
          smtpHost: account.smtp.host,
          smtpPort: account.smtp.port,
          smtpUser: account.user,
          smtpPassEnc: deps.encrypt(account.pass),
          createdAt: new Date(base + i),
        })),
      });
    },
    { timeout: deps.timeoutMs, maxWait: deps.timeoutMs },
  );
}
