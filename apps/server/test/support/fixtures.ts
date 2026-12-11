import { randomUUID } from 'node:crypto';
import type { EmailStatus, PrismaClient, User } from '@prisma/client';

export async function createTestSender(prisma: PrismaClient, user: User, label = 'Sender 1') {
  const tag = randomUUID().slice(0, 8);
  return prisma.sender.create({
    data: {
      userId: user.id,
      label,
      fromEmail: `sender-${tag}@ethereal.email`,
      smtpHost: 'smtp.ethereal.email',
      smtpPort: 587,
      smtpUser: `sender-${tag}@ethereal.email`,
      smtpPassEnc: 'not-used-in-dry-run',
    },
  });
}

export interface EmailFixture {
  toAddress?: string;
  status?: EmailStatus;
  scheduledAt?: Date;
  sentAt?: Date | null;
  failedAt?: Date | null;
  deferCount?: number;
  claimToken?: string | null;
}

/** Inserts a campaign with the given emails directly (bypassing the API) for query tests. */
export async function createCampaignWithEmails(
  prisma: PrismaClient,
  user: User,
  senderId: string,
  emails: EmailFixture[],
  campaign: { subject?: string; bodyHtml?: string } = {},
) {
  const campaignId = randomUUID();
  const now = new Date();
  await prisma.campaign.create({
    data: {
      id: campaignId,
      userId: user.id,
      senderId,
      subject: campaign.subject ?? 'Test subject',
      bodyHtml: campaign.bodyHtml ?? '<p>Hello there, this is the body.</p>',
      startAt: now,
      delayMs: 0,
      hourlyLimit: 100,
      recipientCount: emails.length,
      idempotencyKey: randomUUID(),
    },
  });
  const rows = emails.map((e, i) => ({
    id: randomUUID(),
    campaignId,
    userId: user.id,
    senderId,
    toAddress: e.toAddress ?? `r${i}-${randomUUID().slice(0, 6)}@example.com`,
    seq: i,
    status: e.status ?? 'SCHEDULED',
    plannedAt: e.scheduledAt ?? now,
    scheduledAt: e.scheduledAt ?? now,
    sentAt: e.sentAt ?? null,
    failedAt: e.failedAt ?? null,
    deferCount: e.deferCount ?? 0,
    claimToken: e.claimToken ?? null,
  }));
  await prisma.email.createMany({ data: rows });
  return { campaignId, emailIds: rows.map((r) => r.id) };
}
