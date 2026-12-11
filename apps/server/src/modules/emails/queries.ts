import { Prisma, type EmailStatus, type PrismaClient } from '@prisma/client';
import type {
  EmailDetail,
  EmailListItem,
  EmailStats,
  ListEmailsQuery,
  ListEmailsResponse,
} from '@app/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { htmlToSnippet } from '../campaigns/sanitize.js';

const SNIPPET_LENGTH = 160;

interface Cursor {
  t: string;
  id: string;
}

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string): { t: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>;
    const t = new Date(parsed.t ?? '');
    if (typeof parsed.id === 'string' && parsed.id.length > 0 && !Number.isNaN(t.getTime())) {
      return { t, id: parsed.id };
    }
  } catch {
    // fall through
  }
  throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
}

const statusIn = (statuses: EmailStatus[]) =>
  Prisma.sql`e."status" IN (${Prisma.join(statuses.map((s) => Prisma.sql`${s}::"EmailStatus"`))})`;

interface ListRow {
  id: string;
  campaignId: string;
  toAddress: string;
  status: EmailStatus;
  plannedAt: Date;
  scheduledAt: Date;
  sentAt: Date | null;
  failedAt: Date | null;
  deferCount: number;
  subject: string;
  senderEmail: string;
  sortAt: Date;
}

function toListItem(row: Omit<ListRow, 'sortAt'>, snippet: string): EmailListItem {
  return {
    id: row.id,
    campaignId: row.campaignId,
    toAddress: row.toAddress,
    subject: row.subject,
    snippet,
    senderEmail: row.senderEmail,
    status: row.status,
    plannedAt: row.plannedAt.toISOString(),
    scheduledAt: row.scheduledAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    failedAt: row.failedAt?.toISOString() ?? null,
    deferCount: row.deferCount,
    throttled: row.deferCount > 0,
  };
}

/** Snippets are computed once per campaign on the page, not per row. */
async function snippetsFor(prisma: PrismaClient, campaignIds: string[]) {
  const unique = [...new Set(campaignIds)];
  if (unique.length === 0) return new Map<string, string>();
  const campaigns = await prisma.campaign.findMany({
    where: { id: { in: unique } },
    select: { id: true, bodyHtml: true },
  });
  return new Map(campaigns.map((c) => [c.id, htmlToSnippet(c.bodyHtml, SNIPPET_LENGTH)]));
}

/**
 * Keyset pagination (plan §12). Scheduled: scheduledAt ASC, id ASC.
 * Sent: completion time DESC (sentAt, or failedAt for failures), id DESC.
 */
export async function listEmails(
  prisma: PrismaClient,
  userId: string,
  query: ListEmailsQuery,
): Promise<ListEmailsResponse> {
  const scheduled = query.tab === 'scheduled';
  const sortKey = scheduled
    ? Prisma.sql`e."scheduledAt"`
    : Prisma.sql`COALESCE(e."sentAt", e."failedAt")`;

  const where: Prisma.Sql[] = [Prisma.sql`e."userId" = ${userId}`];
  if (scheduled) {
    where.push(statusIn(['SCHEDULED', 'SENDING']));
    if (query.status === 'throttled') where.push(Prisma.sql`e."deferCount" > 0`);
  } else {
    where.push(
      statusIn(
        query.status === 'sent'
          ? ['SENT']
          : query.status === 'failed'
            ? ['FAILED']
            : ['SENT', 'FAILED'],
      ),
    );
  }
  if (query.cursor) {
    const c = decodeCursor(query.cursor);
    where.push(
      scheduled
        ? Prisma.sql`(${sortKey}, e."id") > (${c.t}, ${c.id})`
        : Prisma.sql`(${sortKey}, e."id") < (${c.t}, ${c.id})`,
    );
  }
  const order = scheduled ? Prisma.sql`ASC` : Prisma.sql`DESC`;

  const rows = await prisma.$queryRaw<ListRow[]>`
    SELECT e."id", e."campaignId", e."toAddress", e."status", e."plannedAt", e."scheduledAt",
           e."sentAt", e."failedAt", e."deferCount", c."subject", s."fromEmail" AS "senderEmail",
           ${sortKey} AS "sortAt"
    FROM "Email" e
    JOIN "Campaign" c ON c."id" = e."campaignId"
    JOIN "Sender" s ON s."id" = e."senderId"
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY "sortAt" ${order}, e."id" ${order}
    LIMIT ${query.limit + 1}`;

  const page = rows.slice(0, query.limit);
  const snippets = await snippetsFor(
    prisma,
    page.map((r) => r.campaignId),
  );
  const last = page.at(-1);
  return {
    items: page.map((r) => toListItem(r, snippets.get(r.campaignId) ?? '')),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor({ t: last.sortAt.toISOString(), id: last.id })
        : null,
  };
}

/**
 * Current list rows for the given ids, scoped to the user (search hydrates its hits here, so
 * status and dates always come from Postgres). Ids that no longer exist are simply absent.
 */
export async function listItemsByIds(
  prisma: PrismaClient,
  userId: string,
  ids: readonly string[],
): Promise<Map<string, EmailListItem>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Omit<ListRow, 'sortAt'>[]>`
    SELECT e."id", e."campaignId", e."toAddress", e."status", e."plannedAt", e."scheduledAt",
           e."sentAt", e."failedAt", e."deferCount", c."subject", s."fromEmail" AS "senderEmail"
    FROM "Email" e
    JOIN "Campaign" c ON c."id" = e."campaignId"
    JOIN "Sender" s ON s."id" = e."senderId"
    WHERE e."userId" = ${userId} AND e."id" IN (${Prisma.join([...ids])})`;
  const snippets = await snippetsFor(
    prisma,
    rows.map((r) => r.campaignId),
  );
  return new Map(rows.map((r) => [r.id, toListItem(r, snippets.get(r.campaignId) ?? '')]));
}

export async function emailStats(prisma: PrismaClient, userId: string): Promise<EmailStats> {
  const groups = await prisma.email.groupBy({
    by: ['status'],
    where: { userId },
    _count: { _all: true },
  });
  const count = (s: EmailStatus) => groups.find((g) => g.status === s)?._count._all ?? 0;
  return {
    scheduled: count('SCHEDULED') + count('SENDING'),
    sent: count('SENT'),
    failed: count('FAILED'),
  };
}

export async function emailDetail(
  prisma: PrismaClient,
  userId: string,
  id: string,
): Promise<EmailDetail> {
  const email = await prisma.email.findFirst({
    where: { id, userId },
    include: {
      campaign: {
        select: {
          id: true,
          subject: true,
          bodyHtml: true,
          startAt: true,
          delayMs: true,
          hourlyLimit: true,
          recipientCount: true,
        },
      },
      sender: { select: { id: true, label: true, fromEmail: true } },
    },
  });
  if (!email) throw notFound('Email not found');

  const { campaign, sender } = email;
  return {
    ...toListItem(
      { ...email, subject: campaign.subject, senderEmail: sender.fromEmail },
      htmlToSnippet(campaign.bodyHtml, SNIPPET_LENGTH),
    ),
    bodyHtml: campaign.bodyHtml,
    messageId: email.messageId,
    previewUrl: email.previewUrl,
    error: email.error,
    sender,
    campaign: {
      id: campaign.id,
      subject: campaign.subject,
      startAt: campaign.startAt.toISOString(),
      delayMs: campaign.delayMs,
      hourlyLimit: campaign.hourlyLimit,
      recipientCount: campaign.recipientCount,
    },
  };
}
