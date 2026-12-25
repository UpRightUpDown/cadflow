import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { cn } from '../cn.ts';

/**
 * A text box for several lines. It grows with its text from `rows` lines, up to about twelve, then
 * scrolls. With `autoFocus`, the cursor starts after the text it holds, to go on writing.
 */
export function Textarea({ className, rows = 3, style, ref, autoFocus, ...props }: ComponentProps<'textarea'>) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => box.current!, []);
  // The browser would start it before the text.
  useLayoutEffect(() => {
    if (autoFocus) box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
  }, [autoFocus]);
  // Sized to its content, a text box ignores `rows`, so the lines it starts with set its smallest
  // height: that many lines, with its padding and border.
  const lines = Number.isFinite(rows) && rows > 0 ? rows : 3;
  return (
    <textarea
      ref={box}
      autoFocus={autoFocus}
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
