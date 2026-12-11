'use client';

import { Toaster as SonnerToaster } from 'sonner';

/** Fire toasts from anywhere: toast.success('Scheduled 12 emails'), toast.error(...). */
export { toast } from 'sonner';

/** Toast host, mounted once in app/providers.tsx. */
export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{ className: 'font-sans text-sm' }}
    />
  );
}
