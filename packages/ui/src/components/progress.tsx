import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/** How much of a task is done, from 0 to 1. Progress is real or not shown, so there is no busy state. */
export function Progress({ value, className, ...props }: ComponentProps<'div'> & { value: number }) {
  const done = Math.min(1, Math.max(0, value));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(done * 100)}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-muted', className)}
      {...props}
    >
      <div className="h-full origin-left rounded-full bg-primary transition-transform duration-200 ease-out" style={{ transform: `scaleX(${done})` }} />
    </div>
  );
}
