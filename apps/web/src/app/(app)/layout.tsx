import type { ReactNode } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';

// Middleware has already checked for a session cookie; the sidebar's /api/auth/me call
// sends the browser to /login if that cookie turns out to be invalid.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-surface">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
