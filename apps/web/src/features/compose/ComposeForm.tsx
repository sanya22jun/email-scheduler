'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Paperclip, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CreateCampaignRequest, CreateCampaignResponse } from '@app/shared';
import {
  Button,
  IconButton,
  Input,
  NumberInput,
  Pill,
  Select,
  Skeleton,
  toast,
} from '@/components/ui';
import { emailKeys } from '@/features/emails/queryKeys';
import { ApiError, api, errorMessage } from '@/lib/api';
import { formatShortDateTime } from '@/lib/format';
import { RecipientField } from './RecipientField';
import { RichTextEditor } from './RichTextEditor';
import { sendLaterLabel } from './sendLater';
import { SendLaterPopover } from './SendLaterPopover';
import { useSenders } from './useSenders';
import {
  serverFieldErrors,
  validateCompose,
  type ComposeErrors,
  type ComposeField,
  type ComposeValues,
} from './validateCompose';

const EMPTY: ComposeValues = {
  senderId: '',
  recipients: [],
  subject: '',
  delaySeconds: '',
  hourlyLimit: '',
  bodyHtml: '',
  sendAt: null,
};

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="pt-1 text-xs text-failed-fg">
      {message}
    </p>
  ) : null;
}

function Row({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <label htmlFor={htmlFor} className="w-[60px] shrink-0 pt-2.5 text-sm text-ink">
        {label}
      </label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** Frames 5–7: compose a campaign and schedule it (now or later). */
export function ComposeForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const senders = useSenders();
  const ids = { from: useId(), to: useId(), subject: useId(), delay: useId(), limit: useId() };
  const errIds = {
    senderId: useId(),
    recipients: useId(),
    subject: useId(),
    delaySeconds: useId(),
    hourlyLimit: useId(),
    bodyHtml: useId(),
    sendAt: useId(),
  } satisfies Record<ComposeField, string>;

  const [values, setValues] = useState<ComposeValues>(EMPTY);
  const [errors, setErrors] = useState<ComposeErrors>({});
  // One key per visit to this page: a double click or a retried request creates one campaign.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  // Default to the first sender once they load.
  const firstSender = senders.data?.senders[0]?.id;
  useEffect(() => {
    if (firstSender) setValues((v) => (v.senderId ? v : { ...v, senderId: firstSender }));
  }, [firstSender]);

  function set<K extends keyof ComposeValues>(field: K, value: ComposeValues[K]) {
    setValues((v) => ({ ...v, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  }

  const submit = useMutation({
    mutationFn: (request: CreateCampaignRequest) =>
      api<CreateCampaignResponse>('/campaigns', {
        method: 'POST',
        body: request,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    onSuccess: (res) => {
      const skipped = res.skipped.invalid + res.skipped.duplicate;
      toast.success(
        `Scheduled ${plural(res.recipientCount, 'email')} — first send at ${formatShortDateTime(res.firstSendAt)}`,
        skipped > 0
          ? { description: `${plural(skipped, 'address')} skipped (invalid or repeated)` }
          : undefined,
      );
      for (const warning of res.warnings) toast.warning(warning);
      void queryClient.invalidateQueries({ queryKey: emailKeys.all });
      router.push('/scheduled');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setErrors(serverFieldErrors(err.details));
      }
      toast.error(errorMessage(err));
    },
  });

  function onSubmit() {
    if (submit.isPending) return;
    const result = validateCompose(values);
    if (!result.ok) {
      setErrors(result.errors);
      toast.error('Check the highlighted fields');
      return;
    }
    setErrors({});
    submit.mutate(result.request);
  }

  // Enter in a single-line field must not send the campaign.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    const inThisForm = e.target instanceof Node && e.currentTarget.contains(e.target);
    if (e.key === 'Enter' && inThisForm && e.target instanceof HTMLInputElement) e.preventDefault();
  }

  const senderOptions =
    senders.data?.senders.map((s) => ({ value: s.id, label: s.fromEmail })) ?? [];
  const describe = (f: ComposeField) => (errors[f] ? errIds[f] : undefined);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // Only this form's own submit: React bubbles events from portaled popovers up here too.
        if (e.target === e.currentTarget) onSubmit();
      }}
      onKeyDown={onKeyDown}
      className="flex min-h-full flex-col"
    >
      <header className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-2">
          <Link
            href="/scheduled"
            aria-label="Back to scheduled emails"
            className="inline-flex size-9 items-center justify-center rounded-full text-ink hover:bg-field"
          >
            <ArrowLeft size={20} />
          </Link>
          <h1 className="text-xl text-ink">Compose New Email</h1>
        </div>
        <div className="flex items-center gap-1.5">
          {values.sendAt ? (
            <Pill tone="brand" className="mr-1 gap-1.5 pr-1">
              {sendLaterLabel(values.sendAt)}
              <button
                type="button"
                aria-label="Send now instead"
                onClick={() => set('sendAt', null)}
                className="inline-flex size-4 items-center justify-center rounded-full text-ink-muted hover:bg-brand-line/50"
              >
                <X className="!size-3" />
              </button>
            </Pill>
          ) : null}
          <IconButton
            label="Attachments"
            tooltip="Attachments aren't supported yet"
            icon={<Paperclip />}
            disabled
          />
          <SendLaterPopover value={values.sendAt} onChange={(at) => set('sendAt', at)} />
          <Button
            type="submit"
            variant="outline-pill"
            size="sm"
            loading={submit.isPending}
            className="ml-1 min-w-[88px] px-5"
          >
            {values.sendAt ? 'Send Later' : 'Send'}
          </Button>
        </div>
      </header>
      {errors.sendAt ? (
        <p id={errIds.sendAt} className="px-6 text-right text-xs text-failed-fg">
          {errors.sendAt}
        </p>
      ) : null}

      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-3 px-6 pt-4 pb-12">
        <Row label="From" htmlFor={ids.from}>
          {senders.data ? (
            <Select
              id={ids.from}
              value={values.senderId}
              onChange={(e) => set('senderId', e.target.value)}
              options={senderOptions}
              aria-invalid={errors.senderId ? true : undefined}
              aria-describedby={describe('senderId')}
            />
          ) : senders.isError ? (
            <p className="pt-2.5 text-sm text-failed-fg">
              Couldn&apos;t load your senders. {errorMessage(senders.error)}{' '}
              <button type="button" className="underline" onClick={() => void senders.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <Skeleton className="h-9 w-56 rounded-lg" />
          )}
          <FieldError id={errIds.senderId} message={errors.senderId} />
        </Row>

        <RecipientField
          id={ids.to}
          value={values.recipients}
          onChange={(next) => set('recipients', next)}
          error={errors.recipients}
          errorId={errIds.recipients}
        />

        <Row label="Subject" htmlFor={ids.subject}>
          <Input
            id={ids.subject}
            variant="underline"
            placeholder="Subject"
            value={values.subject}
            onChange={(e) => set('subject', e.target.value)}
            invalid={Boolean(errors.subject)}
            aria-describedby={describe('subject')}
            maxLength={300}
            className="text-[15px]"
          />
          <FieldError id={errIds.subject} message={errors.subject} />
        </Row>

        <div className="flex flex-wrap items-start gap-x-8 gap-y-2 pt-1">
          <div>
            <label className="flex items-center gap-3 text-sm text-ink" htmlFor={ids.delay}>
              Delay between 2 emails
              <NumberInput
                id={ids.delay}
                min={0}
                step={1}
                value={values.delaySeconds}
                onChange={(e) => set('delaySeconds', e.target.value)}
                invalid={Boolean(errors.delaySeconds)}
                aria-describedby={describe('delaySeconds')}
                title="Seconds between two emails of this campaign"
              />
              <span className="-ml-1 text-xs text-ink-faint">sec</span>
            </label>
            <FieldError id={errIds.delaySeconds} message={errors.delaySeconds} />
          </div>
          <div>
            <label className="flex items-center gap-3 text-sm text-ink" htmlFor={ids.limit}>
              Hourly Limit
              <NumberInput
                id={ids.limit}
                min={1}
                step={1}
                value={values.hourlyLimit}
                onChange={(e) => set('hourlyLimit', e.target.value)}
                invalid={Boolean(errors.hourlyLimit)}
                aria-describedby={describe('hourlyLimit')}
                title="Most emails of this campaign sent in one hour"
              />
            </label>
            <FieldError id={errIds.hourlyLimit} message={errors.hourlyLimit} />
          </div>
        </div>

        <div className="pt-2">
          <RichTextEditor
            onChange={(html) => set('bodyHtml', html)}
            invalid={Boolean(errors.bodyHtml)}
            describedBy={describe('bodyHtml')}
          />
          <FieldError id={errIds.bodyHtml} message={errors.bodyHtml} />
        </div>
      </div>
    </form>
  );
}
