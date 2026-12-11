import type { Metadata } from 'next';
import { EmailDetailView } from '@/features/email-detail/EmailDetailView';

export const metadata: Metadata = { title: 'Email · Email Scheduler' };

export default async function EmailDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EmailDetailView id={id} />;
}
