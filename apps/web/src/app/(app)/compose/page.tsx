import type { Metadata } from 'next';
import { ComposeForm } from '@/features/compose/ComposeForm';

export const metadata: Metadata = { title: 'Compose · Email Scheduler' };

export default function ComposePage() {
  return <ComposeForm />;
}
