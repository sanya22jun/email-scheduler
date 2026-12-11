'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, type FormEvent } from 'react';
import { GoogleG } from '@/components/icons/GoogleG';
import { Button, buttonClasses, Input, toast } from '@/components/ui';

/** Where the API starts the Google flow (a full navigation, not a fetch). */
export const GOOGLE_LOGIN_URL = '/api/auth/google';

export const LOGIN_MESSAGES = {
  oauth: 'Google sign-in failed. Please try again.',
  emailDisabled: "Email sign-in isn't enabled — continue with Google",
} as const;

/** Frame 1. Google is the only real sign-in; the email form is shown as designed. */
export function LoginCard() {
  const params = useSearchParams();
  const router = useRouter();
  const error = params.get('error');

  useEffect(() => {
    if (!error) return;
    // A stable id keeps React's dev double-effect from stacking two toasts.
    toast.error(LOGIN_MESSAGES.oauth, { id: 'login-error' });
    router.replace('/login'); // so a refresh doesn't show it again
  }, [error, router]);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    toast(LOGIN_MESSAGES.emailDisabled, { id: 'login-email' });
  }

  return (
    <div className="w-full max-w-[494px] rounded-[10px] border border-line bg-surface px-14 pt-14 pb-12">
      <h1 className="text-center text-3xl leading-9 font-semibold text-ink">Login</h1>

      <a
        href={GOOGLE_LOGIN_URL}
        className={buttonClasses({ variant: 'soft', fullWidth: true, className: 'mt-8 h-12' })}
      >
        <GoogleG />
        Login with Google
      </a>

      <div className="my-5 flex items-center gap-4 text-xs text-ink-faint" role="separator">
        <span className="h-px flex-1 bg-line" />
        <span className="tracking-wide">or sign up through email</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={onSubmit} className="mt-7 flex flex-col" noValidate>
        <div className="flex flex-col gap-3">
          <Input
            type="email"
            name="email"
            placeholder="Email ID"
            aria-label="Email ID"
            autoComplete="email"
            wrapperClassName="h-14"
            className="placeholder:text-ink-muted"
          />
          <Input
            type="password"
            name="password"
            placeholder="Password"
            aria-label="Password"
            autoComplete="current-password"
            wrapperClassName="h-14"
            className="placeholder:text-ink-muted"
          />
        </div>
        <Button type="submit" variant="solid" fullWidth className="mt-7 h-12">
          Login
        </Button>
      </form>
    </div>
  );
}
