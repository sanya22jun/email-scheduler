'use client';

import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronDown,
  Clock,
  ExternalLink,
  MailX,
  Star,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import type { EmailDetail } from '@app/shared';
import {
  Avatar,
  Button,
  buttonClasses,
  EmptyState,
  IconButton,
  Pill,
  Skeleton,
} from '@/components/ui';
import { useMe } from '@/features/auth/useMe';
import { rowPill } from '@/features/emails/rowPill';
import { ApiError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatShortDateTime } from '@/lib/format';
import { sanitizeBody } from './sanitize';
import { useEmailDetail } from './useEmailDetail';

/** "dc507bde-…" → "#DC507BDE": the short reference shown after the subject. */
export const shortId = (id: string) => `#${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

/** The Scheduled or Sent list this email belongs to. */
export const backHrefFor = (status?: EmailDetail['status']) =>
  status === 'SENT' || status === 'FAILED' ? '/sent' : '/scheduled';

/** The time shown on the right of the sender line. */
export const headlineDate = (e: EmailDetail) => e.sentAt ?? e.failedAt ?? e.scheduledAt;

function Header({ title, back, avatar }: { title: ReactNode; back: string; avatar: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <Link
          href={back}
          aria-label="Back to the list"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink hover:bg-field"
        >
          <ArrowLeft size={20} />
        </Link>
        <h1 className="min-w-0 truncate text-xl text-ink">{title}</h1>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {/* Not part of this app; rendered from the design and explained on hover. */}
        <IconButton label="Star" icon={<Star />} disabled tooltip="Not available" />
        <IconButton label="Archive" icon={<Archive />} disabled tooltip="Not available" />
        <IconButton label="Delete" icon={<Trash2 />} disabled tooltip="Not available" />
        <span aria-hidden className="mx-2 h-6 w-px bg-line" />
        {avatar}
      </div>
    </header>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-faint">{label}</dt>
      <dd className="min-w-0 break-words text-ink-soft">{children}</dd>
    </>
  );
}

/** Frame 4: one email, with its status, the Ethereal preview link and the rendered body. */
export function EmailDetailView({ id }: { id: string }) {
  const me = useMe();
  const detail = useEmailDetail(id);
  const [showFacts, setShowFacts] = useState(false);
  const email = detail.data;
  const body = useMemo(() => (email ? sanitizeBody(email.bodyHtml) : ''), [email]);

  const myAvatar = me.data ? (
    <Avatar name={me.data.name || me.data.email} src={me.data.avatarUrl} size="md" />
  ) : (
    <Skeleton className="size-8 rounded-full" />
  );

  if (!email) {
    const missing =
      detail.error instanceof ApiError &&
      (detail.error.status === 404 || detail.error.status === 400);
    return (
      <div>
        <Header
          title={detail.isError ? '' : <Skeleton className="h-6 w-72" />}
          back="/scheduled"
          avatar={myAvatar}
        />
        {missing ? (
          <EmptyState
            icon={<MailX />}
            title="Email not found"
            description="It may have been removed, or it belongs to another account."
            action={
              <Link
                href="/scheduled"
                className={buttonClasses({ variant: 'outline-pill', size: 'sm' })}
              >
                Back to Scheduled
              </Link>
            }
          />
        ) : detail.isError ? (
          <EmptyState
            icon={<AlertTriangle />}
            title="Couldn't load this email"
            description={errorMessage(detail.error)}
            action={
              <Button variant="outline-pill" size="sm" onClick={() => void detail.refetch()}>
                Try again
              </Button>
            }
          />
        ) : (
          <div
            className="mx-auto flex max-w-[1040px] flex-col gap-4 px-6 pt-4"
            aria-busy="true"
            aria-label="Loading email"
          >
            <div className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="h-4 w-64" />
            </div>
            <Skeleton className="ml-[52px] h-4 w-3/4" />
            <Skeleton className="ml-[52px] h-4 w-2/3" />
            <Skeleton className="ml-[52px] h-4 w-1/2" />
          </div>
        )}
      </div>
    );
  }

  const pill = rowPill(email);
  const senderName = me.data?.name || email.sender.label;
  const completedLabel = email.status === 'FAILED' ? 'Failed at' : 'Sent at';
  const completedAt = email.sentAt ?? email.failedAt;

  return (
    <article>
      <Header
        back={backHrefFor(email.status)}
        avatar={myAvatar}
        title={
          <>
            {email.subject}
            <span className="px-2 text-ink-faint">|</span>
            <span className="text-ink-soft">{shortId(email.id)}</span>
          </>
        }
      />

      <div className="mx-auto max-w-[1040px] px-6 pt-3 pb-16">
        <div className="flex items-start gap-3">
          <Avatar name={senderName} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className="min-w-0 truncate text-sm">
                <span className="font-semibold text-ink">{senderName}</span>{' '}
                <span className="text-ink-muted">&lt;{email.sender.fromEmail}&gt;</span>
              </p>
              <time dateTime={headlineDate(email)} className="shrink-0 text-xs text-ink-muted">
                {formatShortDateTime(headlineDate(email))}
              </time>
            </div>
            <button
              type="button"
              onClick={() => setShowFacts((v) => !v)}
              aria-expanded={showFacts}
              className="mt-0.5 inline-flex items-center gap-1 rounded text-xs text-ink-muted hover:text-ink"
            >
              to {email.toAddress}
              <ChevronDown
                size={14}
                className={cn('transition-transform', showFacts && 'rotate-180')}
              />
            </button>

            {showFacts ? (
              <dl className="mt-2 grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-line p-3 text-xs">
                <Fact label="From">
                  {email.sender.fromEmail} ({email.sender.label})
                </Fact>
                <Fact label="To">{email.toAddress}</Fact>
                <Fact label="Subject">{email.subject}</Fact>
                <Fact label="Planned for">{formatShortDateTime(email.plannedAt)}</Fact>
                <Fact
                  label={email.status === 'SENT' || email.status === 'FAILED' ? 'Slot' : 'Sends at'}
                >
                  {formatShortDateTime(email.scheduledAt)}
                  {email.deferCount > 0 ? ` (moved by the hourly limit ${email.deferCount}×)` : ''}
                </Fact>
                {completedAt ? (
                  <Fact label={completedLabel}>{formatShortDateTime(completedAt)}</Fact>
                ) : null}
                <Fact label="Campaign">
                  {email.campaign.recipientCount.toLocaleString()} recipients ·{' '}
                  {email.campaign.delayMs / 1000}s apart · up to{' '}
                  {email.campaign.hourlyLimit.toLocaleString()}/hour
                </Fact>
                {email.messageId ? <Fact label="Message-ID">{email.messageId}</Fact> : null}
              </dl>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Pill
                tone={pill.tone}
                icon={pill.clock ? <Clock aria-hidden /> : undefined}
                title={pill.title}
              >
                {pill.label}
              </Pill>
              {email.previewUrl ? (
                <a
                  href={email.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClasses({ variant: 'link', className: 'text-xs' })}
                >
                  Open in Ethereal <ExternalLink size={13} aria-hidden />
                </a>
              ) : null}
              {email.status === 'FAILED' && email.error ? (
                <span className="text-xs text-failed-fg">{email.error}</span>
              ) : null}
            </div>

            {body ? (
              <div
                className="rich-text mt-6 text-sm text-ink"
                dangerouslySetInnerHTML={{ __html: body }}
              />
            ) : (
              <p className="mt-6 text-sm text-ink-faint italic">(no message)</p>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
