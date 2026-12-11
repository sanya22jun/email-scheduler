import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Showcase } from './Showcase';

// TEMPORARY (Phase 12): every UI-kit component, for checking against docs/figma/.
// Delete this folder in Phase 16.
export const metadata: Metadata = { title: 'UI kit · Email Scheduler' };

export default function DevUiPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Showcase />;
}
