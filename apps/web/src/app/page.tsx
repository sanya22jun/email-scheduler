import { redirect } from 'next/navigation';
import { HOME_PATH } from '@/lib/authRoutes';

// Middleware sends visitors without a session to /login first.
export default function Home() {
  redirect(HOME_PATH);
}
