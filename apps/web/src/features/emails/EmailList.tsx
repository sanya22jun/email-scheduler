import { AlertTriangle, Inbox, PenSquare, SearchX } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { EmailListItem } from '@app/shared';
import { Button, buttonClasses, EmptyState, Skeleton } from '@/components/ui';
import { EmailRow } from './EmailRow';

export type EmailListState =
  | { kind: 'loading' }
  | { kind: 'error'; title: string; message: string; action: ReactNode }
  | { kind: 'empty'; title: string; description: string; action: 'compose' | ReactNode }
  | {
      kind: 'rows';
      items: EmailListItem[];
      hasMore: boolean;
      loadingMore: boolean;
      onLoadMore: () => void;
    };

const SKELETON_ROWS = 8;

/** The list body: skeleton, error, empty state or rows with "Load more". */
export function EmailList({ state }: { state: EmailListState }) {
  switch (state.kind) {
    case 'loading':
      return (
        <ul aria-busy="true" aria-label="Loading emails">
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <li key={i} className="flex h-14 items-center gap-4 border-b border-line-soft px-6">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-6 w-28 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </li>
          ))}
        </ul>
      );

    case 'error':
      return (
        <EmptyState
          icon={<AlertTriangle />}
          title={state.title}
          description={state.message}
          action={state.action}
        />
      );

    case 'empty':
      return (
        <EmptyState
          icon={state.action === 'compose' ? <Inbox /> : <SearchX />}
          title={state.title}
          description={state.description}
          action={
            state.action === 'compose' ? (
              <Link
                href="/compose"
                className={buttonClasses({ variant: 'outline-pill', className: 'px-6' })}
              >
                <PenSquare size={16} aria-hidden />
                Compose
              </Link>
            ) : (
              state.action
            )
          }
        />
      );

    case 'rows':
      return (
        <>
          <ul>
            {state.items.map((item) => (
              <EmailRow key={item.id} item={item} />
            ))}
          </ul>
          {state.hasMore ? (
            <div className="flex justify-center py-6">
              <Button
                variant="outline-pill"
                size="sm"
                loading={state.loadingMore}
                onClick={state.onLoadMore}
              >
                Load more
              </Button>
            </div>
          ) : null}
        </>
      );
  }
}
