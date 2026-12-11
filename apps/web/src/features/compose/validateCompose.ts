import {
  CAMPAIGN_LIMITS,
  createCampaignRequestSchema,
  type CreateCampaignRequest,
} from '@app/shared';

/** What the form holds. Number boxes stay strings so "blank" can be told apart from 0. */
export interface ComposeValues {
  senderId: string;
  recipients: string[];
  subject: string;
  delaySeconds: string;
  hourlyLimit: string;
  bodyHtml: string;
  /** null = send now. */
  sendAt: Date | null;
}

export type ComposeField =
  'senderId' | 'recipients' | 'subject' | 'delaySeconds' | 'hourlyLimit' | 'bodyHtml' | 'sendAt';

export type ComposeErrors = Partial<Record<ComposeField, string>>;

export type ComposeValidation =
  { ok: true; request: CreateCampaignRequest } | { ok: false; errors: ComposeErrors };

const FIELD_MESSAGES: Partial<Record<ComposeField, string>> = {
  senderId: 'Choose a sender',
  recipients: `Add between 1 and ${CAMPAIGN_LIMITS.recipientsMax.toLocaleString('en-US')} recipients`,
  subject: `Add a subject (up to ${CAMPAIGN_LIMITS.subjectMaxLength} characters)`,
  delaySeconds: `Seconds between emails: 0–${CAMPAIGN_LIMITS.delaySecondsMax}`,
  hourlyLimit: `Emails per hour: 1–${CAMPAIGN_LIMITS.hourlyLimitMax.toLocaleString('en-US')}`,
  bodyHtml: 'The message is too long (100 KB max)',
};

const FIELDS = new Set<string>([
  'senderId',
  'recipients',
  'subject',
  'delaySeconds',
  'hourlyLimit',
  'bodyHtml',
  'sendAt',
] satisfies ComposeField[]);

const isField = (k: unknown): k is ComposeField => typeof k === 'string' && FIELDS.has(k);

/** "12" → 12; blank, decimals and junk → NaN (the schema then rejects it). */
const toInt = (s: string) => (/^\s*\d+\s*$/.test(s) ? Number(s) : Number.NaN);

/**
 * Client-side check that mirrors the shared zod schema (plan §13.2), plus the form's own rules:
 * both number boxes are required, and a Send Later time must be in the future.
 */
export function validateCompose(values: ComposeValues, now: Date = new Date()): ComposeValidation {
  const errors: ComposeErrors = {};
  if (values.delaySeconds.trim() === '') errors.delaySeconds = 'Required';
  if (values.hourlyLimit.trim() === '') errors.hourlyLimit = 'Required';
  if (values.sendAt && values.sendAt.getTime() <= now.getTime()) {
    errors.sendAt = 'The send time has passed. Pick a new one or send now.';
  }

  const candidate = {
    senderId: values.senderId,
    subject: values.subject,
    bodyHtml: values.bodyHtml,
    delaySeconds: toInt(values.delaySeconds),
    hourlyLimit: toInt(values.hourlyLimit),
    recipients: values.recipients,
    ...(values.sendAt ? { startAt: values.sendAt.toISOString() } : {}),
  };
  const parsed = createCampaignRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (isField(field) && !errors[field]) errors[field] = FIELD_MESSAGES[field] ?? issue.message;
    }
  }

  if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, request: parsed.data };
}

/** Maps the API's VALIDATION_ERROR details ([{ path, message }]) onto form fields. */
export function serverFieldErrors(details: unknown): ComposeErrors {
  const errors: ComposeErrors = {};
  if (!Array.isArray(details)) return errors;
  for (const d of details as { path?: unknown; message?: unknown }[]) {
    const root = typeof d.path === 'string' ? d.path.split('.')[0] : undefined;
    const field = root === 'startAt' ? 'sendAt' : root;
    if (isField(field) && typeof d.message === 'string' && !errors[field]) {
      errors[field] = d.message;
    }
  }
  return errors;
}
