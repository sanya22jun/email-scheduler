import type { Metadata } from 'next';
import { EmailsView } from '@/features/emails/EmailsView';

export const metadata: Metadata = { title: 'Sent · Email Scheduler' };

export default function SentPage() {
  return <EmailsView tab="sent" />;
}
