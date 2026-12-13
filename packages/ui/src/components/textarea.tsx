import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/** A text box for several lines. It grows with its text from `rows` lines, up to about twelve, then scrolls. */
export function Textarea({ className, rows = 3, style, ...props }: ComponentProps<'textarea'>) {
  // Sized to its content, a text box ignores `rows`, so the lines it starts with set its smallest
  // height: that many lines, with its padding and border.
  const lines = Number.isFinite(rows) && rows > 0 ? rows : 3;
  return (
    <textarea
      rows={lines}
      style={{ minHeight: `calc(${lines}lh + 0.75rem + 2px)`, ...style }}
      className={cn(
        'field-sizing-content block max-h-60 w-full min-w-0 resize-none rounded-md border border-input bg-surface px-2 py-1.5 text-sm text-foreground outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-40',
        className,
      )}
      {...props}
    />
  );
}
