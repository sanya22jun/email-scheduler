import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginCard } from '@/features/auth/LoginCard';

export const metadata: Metadata = { title: 'Login · Email Scheduler' };

// Middleware sends signed-in users on to /scheduled before this renders.
export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4 py-10">
      {/* useSearchParams (the ?error=oauth toast) needs a Suspense boundary. */}
      <Suspense>
        <LoginCard />
      </Suspense>
    </main>
  );
}
