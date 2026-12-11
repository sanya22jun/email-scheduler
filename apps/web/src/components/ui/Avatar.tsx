'use client';

import { useState } from 'react';
import { cn } from '@/lib/cn';

export type AvatarSize = 'sm' | 'md' | 'lg';

const sizes: Record<AvatarSize, string> = {
  sm: 'size-7 text-xs',
  md: 'size-8 text-sm',
  lg: 'size-10 text-base',
};

/** First letter of the name (or email), upper-cased; "?" when there's nothing usable. */
export function initialOf(name: string | null | undefined): string {
  const ch = (name ?? '').trim().match(/\p{L}|\p{N}/u)?.[0];
  return ch ? ch.toLocaleUpperCase() : '?';
}

export interface AvatarProps {
  /** Used for the alt text and the fallback initial. */
  name: string;
  src?: string | null;
  size?: AvatarSize;
  className?: string;
}

/** Photo when available, otherwise the initial in a green circle (frame 4). */
export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium select-none',
        showImage ? 'bg-field' : 'bg-brand-dot text-white',
        sizes[size],
        className,
      )}
    >
      {showImage ? (
        // Google profile photos: a plain <img> avoids next/image remote-host config for a 32px avatar.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src!}
          alt={name}
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : (
        <span role="img" aria-label={name}>
          {initialOf(name)}
        </span>
      )}
    </span>
  );
}
