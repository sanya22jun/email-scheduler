'use client';

import {
  Archive,
  ArrowLeft,
  Clock,
  Inbox,
  ListFilter,
  LogOut,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Hash,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { GoogleG } from '@/components/icons/GoogleG';
import { Logo } from '@/components/layout/Logo';
import {
  Avatar,
  Button,
  EmptyState,
  IconButton,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  NumberInput,
  Pill,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Select,
  Skeleton,
  Spinner,
  toast,
} from '@/components/ui';
import { formatScheduleTime } from '@/lib/format';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line-soft py-8">
      <h2 className="mb-4 text-xs tracking-wide text-ink-faint uppercase">{title}</h2>
      <div className="flex flex-wrap items-center gap-4">{children}</div>
    </section>
  );
}

function HealthCheck() {
  const [result, setResult] = useState<string>('not run');
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const res = await fetch('/api/healthz', { credentials: 'include' });
      setResult(`${res.status} ${JSON.stringify(await res.json())}`);
    } catch (err) {
      setResult(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex w-full flex-col gap-3">
      <Button variant="outline-pill" size="sm" loading={busy} onClick={run} className="self-start">
        GET /api/healthz
      </Button>
      <code className="rounded-lg bg-panel p-3 text-xs break-all text-ink-soft">{result}</code>
    </div>
  );
}

// Fixed instant: a Date.now() here would render differently on the server and in the browser.
const SAMPLE_SLOT = '2026-11-03T09:15:12';

export function Showcase() {
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');

  return (
    <main className="mx-auto max-w-5xl px-8 py-10">
      <div className="flex items-center justify-between">
        <Logo />
        <span className="text-xs text-ink-faint">
          Temporary page (Phase 12) · removed in Phase 16
        </span>
      </div>

      <Section title="Buttons">
        <Button variant="solid" size="lg" className="w-80">
          Login
        </Button>
        <Button variant="soft" size="lg" className="w-80" icon={<GoogleG />}>
          Login with Google
        </Button>
        <Button variant="outline-pill" className="w-52">
          Compose
        </Button>
        <Button variant="outline-pill" size="sm">
          Send
        </Button>
        <Button variant="outline-pill" size="sm">
          Send Later
        </Button>
        <Button variant="ghost" size="sm">
          Cancel
        </Button>
        <Button variant="outline-pill" size="sm">
          Done
        </Button>
        <Button variant="link" icon={<Upload size={16} />}>
          Upload List
        </Button>
        <Button
          variant="outline-pill"
          size="sm"
          loading={loading}
          onClick={() => {
            setLoading(true);
            setTimeout(() => setLoading(false), 1500);
          }}
        >
          Click to load
        </Button>
        <Button variant="solid" disabled>
          Disabled
        </Button>
      </Section>

      <Section title="Icon buttons (hover for tooltips)">
        <IconButton label="Back" icon={<ArrowLeft />} tooltip={false} className="text-ink" />
        <IconButton label="Filter" icon={<ListFilter />} />
        <IconButton label="Refresh" icon={<RefreshCw />} />
        <IconButton label="Refreshing" icon={<RefreshCw />} loading />
        <IconButton label="Star" icon={<Star />} size="sm" disabled tooltip="Not available" />
        <IconButton label="Archive" icon={<Archive />} disabled tooltip="Not available" />
        <IconButton label="Delete" icon={<Trash2 />} disabled tooltip="Not available" />
        <IconButton label="Attachments aren't supported" icon={<Paperclip />} disabled />
        <IconButton label="Send later" icon={<Clock />} />
        <IconButton label="Send time set" icon={<Clock />} active />
      </Section>

      <Section title="Inputs">
        <div className="flex w-80 flex-col gap-2.5">
          <Input placeholder="Email ID" type="email" />
          <Input placeholder="Password" type="password" />
          <Input placeholder="Invalid" invalid defaultValue="not-an-email" />
        </div>
        <Input
          variant="search"
          placeholder="Search"
          leading={<Search />}
          wrapperClassName="w-96"
          aria-label="Search emails"
        />
        <div className="flex w-full flex-col gap-1">
          <Input
            variant="underline"
            placeholder="recipient@example.com"
            leading={<span className="w-14 text-ink">To</span>}
            trailing={
              <Button variant="link" icon={<Upload size={16} />}>
                Upload List
              </Button>
            }
          />
          <Input
            variant="underline"
            placeholder="Subject"
            leading={<span className="w-14 text-ink">Subject</span>}
          />
        </div>
      </Section>

      <Section title="Number inputs & select">
        <label className="flex items-center gap-3 text-ink">
          Delay between 2 emails <NumberInput min={0} aria-label="Delay between 2 emails" />
        </label>
        <label className="flex items-center gap-3 text-ink">
          Hourly Limit <NumberInput min={1} aria-label="Hourly limit" />
        </label>
        <label className="flex items-center gap-3 text-ink">
          From
          <Select
            aria-label="From"
            defaultValue="a"
            options={[
              { value: 'a', label: 'oliver.brown@domain.io' },
              { value: 'b', label: 'sender2@ethereal.email' },
            ]}
          />
        </label>
      </Section>

      <Section title="Pills">
        <Pill tone="scheduled" icon={<Clock />}>
          {formatScheduleTime(SAMPLE_SLOT)}
        </Pill>
        <Pill tone="throttled" icon={<Clock />}>
          Throttled
        </Pill>
        <Pill tone="sent">Sent</Pill>
        <Pill tone="failed">Failed</Pill>
        <Pill tone="neutral">Neutral</Pill>
        <Pill tone="brand">tame@jmail.com</Pill>
        <Pill tone="brand">+4</Pill>
      </Section>

      <Section title="Avatars">
        <Avatar name="Amanda Clark" size="lg" />
        <Avatar name="broken image" src="/does-not-exist.png" />
        <Avatar name="" size="sm" />
      </Section>

      <Section title="Spinner & skeleton rows">
        <Spinner />
        <Spinner size={24} className="text-brand" />
        <div className="flex w-full flex-col">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-12 items-center gap-6 border-b border-line-soft px-4">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-6 w-28 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Popover & menu">
        <Popover>
          <PopoverTrigger asChild>
            <IconButton label="Send later" icon={<Clock />} tooltip={false} />
          </PopoverTrigger>
          <PopoverContent>
            <p className="mb-3 font-medium">Send Later</p>
            <Input variant="underline" type="datetime-local" aria-label="Pick date & time" />
            <ul className="mt-3 flex flex-col gap-1 text-ink-soft">
              {['Tomorrow', 'Tomorrow, 10:00 AM', 'Tomorrow, 11:00 AM', 'Tomorrow, 3:00 PM'].map(
                (p) => (
                  <li key={p}>
                    <button
                      type="button"
                      className="h-8 w-full rounded-md px-1 text-left hover:bg-field"
                    >
                      {p}
                    </button>
                  </li>
                ),
              )}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <PopoverClose asChild>
                <Button variant="ghost" size="sm">
                  Cancel
                </Button>
              </PopoverClose>
              <PopoverClose asChild>
                <Button variant="outline-pill" size="sm">
                  Done
                </Button>
              </PopoverClose>
            </div>
          </PopoverContent>
        </Popover>

        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              className="flex w-56 items-center gap-2.5 rounded-xl bg-field p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              <Avatar name="Oliver Brown" size="md" />
              <span className="min-w-0">
                <span className="block truncate text-ink">Oliver Brown</span>
                <span className="block truncate text-xs text-ink-muted">
                  oliver.brown@domain.io
                </span>
              </span>
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuLabel>Slack</MenuLabel>
            <MenuItem>
              <Hash /> Connect Slack
            </MenuItem>
            <MenuSeparator />
            <MenuItem destructive>
              <LogOut /> Logout
            </MenuItem>
          </MenuContent>
        </Menu>

        <Menu>
          <MenuTrigger asChild>
            <IconButton label="Filter" icon={<ListFilter />} tooltip={false} />
          </MenuTrigger>
          <MenuContent>
            <MenuRadioGroup value={filter} onValueChange={setFilter}>
              <MenuRadioItem value="all">All</MenuRadioItem>
              <MenuRadioItem value="sent">Sent</MenuRadioItem>
              <MenuRadioItem value="failed">Failed</MenuRadioItem>
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </Section>

      <Section title="Toasts">
        <Button
          variant="outline-pill"
          size="sm"
          onClick={() => toast.success('Scheduled 12 emails — first send at Tue 9:15 AM')}
        >
          Success
        </Button>
        <Button
          variant="outline-pill"
          size="sm"
          onClick={() => toast.error('Search is temporarily unavailable.')}
        >
          Error
        </Button>
        <Button
          variant="outline-pill"
          size="sm"
          onClick={() => toast("Email sign-in isn't enabled — continue with Google")}
        >
          Info
        </Button>
      </Section>

      <Section title="Empty state">
        <EmptyState
          className="w-full rounded-xl border border-dashed border-line"
          icon={<Inbox />}
          title="No scheduled emails"
          description="Compose a campaign and it will show up here until it sends."
          action={
            <Button variant="outline-pill" icon={<Send size={16} />}>
              Compose
            </Button>
          }
        />
      </Section>

      <Section title="API through the Next rewrite">
        <HealthCheck />
      </Section>
    </main>
  );
}
