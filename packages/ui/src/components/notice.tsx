import { CircleAlert } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/**
 * A line beside the thing it is about that needs the person: a warning about how something stands,
 * or an error from what they just did, which is read out at once. A warning that appears because of
 * a change, not one that stands on a list, takes role="status" to be read out too.
 */
export function Notice({ tone, className, children, ...props }: ComponentProps<'p'> & { tone: 'warning' | 'error' }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : undefined}
      className={cn('flex max-w-[60ch] items-start gap-1.5 text-xs', tone === 'error' ? 'text-destructive' : 'text-warning', className)}
      {...props}
    >
      <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
      <span>{children}</span>
    </p>
  );
}
