import type { EmailTab } from '@app/shared';
import type { FilterValue } from './rowPill';

export interface EmptyCopy {
  title: string;
  description: string;
  /** Offer "Compose" (nothing exists yet) or a way back (search/filter hid everything). */
  cta: 'compose' | 'clear-search' | 'clear-filter';
}

/** What to say when a page comes back with no rows. */
export function emptyCopy(tab: EmailTab, filter: FilterValue, q: string): EmptyCopy {
  const query = q.trim();
  if (query) {
    return {
      title: `No matches for “${query}”`,
      description: `Nothing in ${tab === 'scheduled' ? 'Scheduled' : 'Sent'}${
        filter === 'all' ? '' : ` (${filter})`
      } matches. Try a recipient, a subject word or a word from the body.`,
      cta: 'clear-search',
    };
  }
  if (filter === 'throttled') {
    return {
      title: 'No throttled emails',
      description: 'Emails pushed to a later window by the hourly limit show up here.',
      cta: 'clear-filter',
    };
  }
  if (filter === 'failed') {
    return {
      title: 'No failed emails',
      description: 'Every email that went out was delivered.',
      cta: 'clear-filter',
    };
  }
  if (filter === 'sent') {
    return {
      title: 'Nothing delivered yet',
      description: 'Delivered emails show up here.',
      cta: 'clear-filter',
    };
  }
  return tab === 'scheduled'
    ? {
        title: 'No scheduled emails',
        description: 'Compose a campaign and its emails wait here until they send.',
        cta: 'compose',
      }
    : {
        title: 'No sent emails yet',
        description: 'Emails move here once they are delivered or fail.',
        cta: 'compose',
      };
}
