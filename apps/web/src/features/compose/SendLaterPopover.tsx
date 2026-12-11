'use client';

import { Clock } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  IconButton,
  Input,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { toDateTimeLocalValue } from '@/lib/format';
import {
  fromDateTimeLocalValue,
  sendLaterError,
  sendLaterLabel,
  sendLaterPresets,
  type SendLaterPreset,
} from './sendLater';

export interface SendLaterPopoverProps {
  /** null = send now. */
  value: Date | null;
  onChange: (next: Date | null) => void;
}

/** The clock button and its "Send Later" panel (frame 5). */
export function SendLaterPopover({ value, onChange }: SendLaterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [presets, setPresets] = useState<SendLaterPreset[]>([]);
  const [error, setError] = useState<string | null>(null);

  function onOpenChange(next: boolean) {
    if (next) {
      // Fresh presets each time: "Tomorrow" is relative to now.
      setPresets(sendLaterPresets());
      setDraft(value ? toDateTimeLocalValue(value) : '');
      setError(null);
    }
    setOpen(next);
  }

  function done() {
    const at = fromDateTimeLocalValue(draft);
    const problem = sendLaterError(at);
    if (problem) {
      setError(problem);
      return;
    }
    onChange(at);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <IconButton
          label={value ? `Send later: ${sendLaterLabel(value)}` : 'Send later'}
          icon={<Clock />}
          active={value !== null}
        />
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" aria-label="Send later">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // The popover is portaled, but React still bubbles this submit to the compose form.
            e.stopPropagation();
            done();
          }}
          className="flex flex-col"
        >
          <p className="px-4 pt-4 pb-3 font-medium text-ink">Send Later</p>
          <div className="px-4">
            <Input
              variant="underline"
              type="datetime-local"
              aria-label="Pick date & time"
              value={draft}
              min={toDateTimeLocalValue(new Date())}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              invalid={error !== null}
              className="text-ink-soft"
            />
            {error ? <p className="pt-1 text-xs text-failed-fg">{error}</p> : null}
          </div>
          <ul className="flex flex-col px-2 pt-2 pb-4">
            {presets.map((p) => {
              const selected = draft === toDateTimeLocalValue(p.at);
              return (
                <li key={p.label}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDraft(toDateTimeLocalValue(p.at));
                      setError(null);
                    }}
                    className={cn(
                      'h-8 w-full rounded-md px-2 text-left text-sm transition-colors',
                      selected ? 'bg-brand-soft text-ink' : 'text-ink-soft hover:bg-field',
                    )}
                  >
                    {p.label}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-2 px-4 pb-4">
            {value ? (
              <Button
                variant="link"
                className="mr-auto text-xs text-ink-muted"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                Send now instead
              </Button>
            ) : null}
            <PopoverClose asChild>
              <Button variant="ghost" size="sm" className={value ? '' : 'ml-auto'}>
                Cancel
              </Button>
            </PopoverClose>
            <Button type="submit" variant="outline-pill" size="sm" className="px-5">
              Done
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
