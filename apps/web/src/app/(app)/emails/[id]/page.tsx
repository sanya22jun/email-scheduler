import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/ui';

// TEMPORARY: row-click target until the detail view lands in Phase 16.
export default async function EmailDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="px-6 py-5">
      <Link
        href="/scheduled"
        className="inline-flex items-center gap-2 text-sm text-ink-soft hover:text-ink"
      >
        <ArrowLeft size={18} aria-hidden /> Back
      </Link>
      <EmptyState title="Email detail comes in Phase 16" description={`Email ${id}`} />
    </div>
  );
}
