import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        'h-7 w-full min-w-0 rounded-md border border-input bg-surface px-2 text-sm text-foreground outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-40',
        className,
      )}
      {...props}
    />
  );
}
