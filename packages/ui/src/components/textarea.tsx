import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/** A text box for several lines. It grows with its text from `rows` lines, up to about twelve, then scrolls. */
export function Textarea({ className, rows = 3, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={rows}
      className={cn(
        'field-sizing-content block max-h-60 min-h-14 w-full min-w-0 resize-none rounded-md border border-input bg-surface px-2 py-1.5 text-sm text-foreground outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-40',
        className,
      )}
      {...props}
    />
  );
}
