'use client';

import { Upload, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from 'react';
import { CAMPAIGN_LIMITS } from '@app/shared';
import { Button, Pill, toast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { leadFileKind, parseLeads, parseTyped, type ParsedLeads } from './leadParser';

/** Chips shown before the "+N" chip (frame 7). */
const COLLAPSED_CHIPS = 3;

export interface RecipientFieldProps {
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  error?: string;
  errorId?: string;
}

/** Adds addresses not already present, keeping order. */
function merge(current: string[], incoming: string[]): { next: string[]; added: number } {
  const seen = new Set(current);
  const next = [...current];
  for (const email of incoming) {
    if (!seen.has(email)) {
      seen.add(email);
      next.push(email);
    }
  }
  return { next, added: next.length - current.length };
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * The "To" row (frames 5–7): recipient chips, typing/pasting addresses (Enter, comma or
 * semicolon adds; Backspace removes the last), and "Upload List" for a .csv/.txt of leads.
 */
export function RecipientField({ id, value, onChange, error, errorId }: RecipientFieldProps) {
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [upload, setUpload] = useState<(ParsedLeads & { fileName: string }) | null>(null);
  const [expanded, setExpanded] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLInputElement>(null);

  /** Adds the valid addresses in `text`; returns the part that wasn't valid. */
  function commit(text: string): string {
    const parsed = parseTyped(text);
    if (parsed.valid.length > 0) onChange(merge(value, parsed.valid).next);
    const leftover = text
      .split(/[\s,;]+/)
      .filter((t) => t.trim() !== '' && parseTyped(t).valid.length === 0);
    if (leftover.length > 0) {
      setDraftError(`“${leftover[0]}” isn't a valid email address`);
      return leftover.join(', ');
    }
    setDraftError(null);
    return '';
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'Enter' || e.key === ',' || e.key === ';') && draft.trim() !== '') {
      e.preventDefault();
      setDraft(commit(draft));
    } else if (e.key === 'Enter') {
      e.preventDefault(); // never submit the form from the To field
    } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      e.preventDefault();
      onChange(value.slice(0, -1));
    }
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    if (!/[\s,;]/.test(text.trim())) return; // a single address: let it land in the input
    e.preventDefault();
    setDraft(commit(`${draft} ${text}`));
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (!file) return;
    const kind = leadFileKind(file.name);
    if (!kind) {
      toast.error('Upload a .csv or .txt file');
      return;
    }
    if (file.size > CAMPAIGN_LIMITS.leadFileMaxBytes) {
      toast.error(`That file is larger than ${CAMPAIGN_LIMITS.leadFileMaxBytes / 1024 / 1024} MB`);
      return;
    }
    const parsed = parseLeads(await file.text(), kind);
    setUpload({ ...parsed, fileName: file.name });
    if (parsed.valid.length === 0) {
      toast.error(`No email addresses found in ${file.name}`);
      return;
    }
    onChange(merge(value, parsed.valid).next);
  }

  const remove = (email: string) => onChange(value.filter((v) => v !== email));
  const shown = expanded ? value : value.slice(0, COLLAPSED_CHIPS);
  const hidden = value.length - shown.length;
  const message = draftError ?? error;

  return (
    <div>
      <div className="flex items-start gap-3">
        <label htmlFor={id} className="w-[60px] shrink-0 pt-3 text-sm text-ink">
          To
        </label>
        <div
          className={cn(
            'flex min-h-11 min-w-0 flex-1 items-start gap-3 border-b py-2 transition-colors focus-within:border-brand',
            message ? 'border-failed-fg' : 'border-line',
          )}
        >
          <div
            className={cn(
              'flex min-w-0 flex-1 flex-wrap items-center gap-1.5',
              expanded && 'max-h-40 overflow-y-auto pr-1',
            )}
            onClick={() => textInput.current?.focus()}
          >
            {shown.map((email) => (
              <Pill key={email} tone="brand" className="group h-7 gap-1 pr-1 pl-2.5 text-[13px]">
                {email}
                <button
                  type="button"
                  aria-label={`Remove ${email}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(email);
                  }}
                  className="inline-flex size-4 items-center justify-center rounded-full text-ink-muted opacity-60 hover:bg-brand-line/50 hover:opacity-100 focus-visible:opacity-100"
                >
                  <X className="!size-3" />
                </button>
              </Pill>
            ))}
            {hidden > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded(true);
                }}
                aria-label={`Show ${plural(hidden, 'more recipient')}`}
                className="inline-flex h-7 items-center rounded-full border border-brand-line bg-brand-soft px-2.5 text-[13px] text-ink hover:bg-brand-line/40"
              >
                +{hidden.toLocaleString()}
              </button>
            ) : null}
            {expanded && value.length > COLLAPSED_CHIPS ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded(false);
                }}
                className="h-7 px-1 text-[13px] text-ink-muted hover:text-ink"
              >
                Show less
              </button>
            ) : null}
            <input
              ref={textInput}
              id={id}
              type="text"
              inputMode="email"
              autoComplete="off"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onBlur={() => draft.trim() && setDraft(commit(draft))}
              placeholder={value.length === 0 ? 'recipient@example.com' : ''}
              aria-invalid={message ? true : undefined}
              aria-describedby={message ? errorId : undefined}
              className="h-7 min-w-40 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            />
          </div>
          <Button
            variant="link"
            icon={<Upload size={16} />}
            onClick={() => fileInput.current?.click()}
            className="mt-1 shrink-0"
          >
            Upload List
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            className="hidden"
            onChange={(e) => void onFile(e)}
            aria-hidden
            tabIndex={-1}
          />
        </div>
      </div>
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 pt-1 pl-[72px] text-xs">
        {message ? (
          <span id={errorId} className="text-failed-fg">
            {message}
          </span>
        ) : null}
        {upload && upload.valid.length > 0 ? (
          <span className="text-ink-muted" role="status">
            <strong className="font-semibold text-ink">
              {upload.valid.length.toLocaleString()}
            </strong>{' '}
            email {upload.valid.length === 1 ? 'address' : 'addresses'} detected in{' '}
            {upload.fileName}
            {upload.invalidCount > 0 ? ` · ${plural(upload.invalidCount, 'invalid')} skipped` : ''}
            {upload.duplicateCount > 0
              ? ` · ${plural(upload.duplicateCount, 'duplicate')} removed`
              : ''}
          </span>
        ) : null}
        {value.length > 0 ? (
          <span className="ml-auto text-ink-faint">{plural(value.length, 'recipient')}</span>
        ) : null}
      </div>
    </div>
  );
}
