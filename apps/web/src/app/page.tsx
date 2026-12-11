import Link from 'next/link';
import { Logo } from '@/components/layout/Logo';
import { buttonClasses } from '@/components/ui';

// Placeholder until the app shell lands (Phase 14), when "/" redirects to /scheduled.
export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6">
      <Logo />
      <Link href="/dev/ui" className={buttonClasses({ variant: 'outline-pill' })}>
        Open the UI kit
      </Link>
    </main>
  );
}
