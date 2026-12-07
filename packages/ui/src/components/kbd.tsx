import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/** Keys as cadflow writes them, such as Ctrl+Shift+T or the sequence Ctrl+K Ctrl+S. */
export function Kbd({ keys, className, ...props }: ComponentProps<'span'> & { keys: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)} {...props}>
      {keys.split(' ').map((chord, i) => (
        <kbd
          // A sequence repeats chords, so the place is part of the key.
          key={`${i}-${chord}`}
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border bg-muted px-1.5 font-sans text-2xs text-muted-foreground tabular-nums"
        >
          {chord}
        </kbd>
      ))}
    </span>
  );
}
