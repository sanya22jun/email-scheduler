import type { Metadata } from 'next';
import { EmailsView } from '@/features/emails/EmailsView';

export const metadata: Metadata = { title: 'Scheduled · Email Scheduler' };

export default function ScheduledPage() {
  return <EmailsView tab="scheduled" />;
}
